import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

// Database sementara agar tes tidak menghapus data asli & tidak menyentuh Supabase
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.SUPABASE_SECRET_KEY;
delete process.env.SUPABASE_ANON_KEY;
process.env.SQLITE_DB_PATH = path.join(os.tmpdir(), `inventory-test-${process.pid}.db`);

const { getDb, resetDatabaseForSeed } = await import('../src/db.mjs');
const {
  computeInventoryMetrics,
  createProduct,
  decidePurchaseOrder,
  deleteProduct,
  executeTool,
  getEnrichedProducts,
  getProductBySku,
  getRecentTraces,
  updateProduct,
} = await import('../src/tools.mjs');
const { runAgentTurn } = await import('../src/agentHarness.mjs');
const { buildReport } = await import('../src/excel.mjs');
const { resolveRequestUrl } = await import('../src/router.mjs');

console.log('Running deterministic inventory & agent harness tests...');

// 1. Seed & verify 100 SKUs and 6 suppliers
const db = await getDb();
await resetDatabaseForSeed();
assert.equal(db.prepare('SELECT COUNT(*) AS c FROM products').get().c, 100, 'Harus ada tepat 100 SKU');
assert.equal(db.prepare('SELECT COUNT(*) AS c FROM suppliers').get().c, 6, 'Harus ada tepat 6 supplier');

// 2. Verify deterministic Safety Stock, ROP, and EOQ math
const metrics = computeInventoryMetrics({
  avg_daily_demand: 20,
  demand_std_dev: 5,
  lead_time_days: 4,
  service_level: 0.95,
  unit_cost: 10000,
  ordering_cost: 50000,
  holding_cost_rate: 0.2,
  current_stock: 10,
});
assert.equal(metrics.safety_stock, Math.ceil(1.645 * 5 * Math.sqrt(4)));
assert.equal(metrics.rop, Math.ceil(20 * 4 + metrics.safety_stock));
assert.equal(metrics.eoq, Math.ceil(Math.sqrt((2 * 20 * 365 * 50000) / 2000)));
assert.equal(metrics.status, 'CRITICAL');

// 3. Verify Agentic multi-step turn: audit stockout + create draft PO
const events = [];
const auditTurn = await runAgentTurn({
  sessionId: 'TEST-SES',
  message: 'Audit stok kritis Sembako dan buatkan draft PO untuk 2 item teratas',
  forceLocal: true,
  emit: (event, data) => events.push({ event, data }),
});
assert.equal(auditTurn.model_used, 'deterministic-fallback');
assert.ok(events.some((e) => e.event === 'plan'), 'Harus memancarkan event plan');
assert.ok(events.some((e) => e.event === 'tool_result' && e.data.tool === 'detect_stockout'));
assert.ok(events.some((e) => e.event === 'tool_result' && e.data.tool === 'draft_po'));

const poBlock = auditTurn.message.metadata.blocks.find((b) => b.type === 'po_cards');
assert.ok(poBlock && poBlock.orders.length > 0, 'Harus ada kartu Draft PO interaktif di dalam chat');

// 4. Verify Human-in-the-Loop: stock does NOT change on PENDING, increases on APPROVED
const targetPo = poBlock.orders[0];
const firstItem = targetPo.items[0];
const stockBefore = (await getEnrichedProducts({ search: firstItem.sku }))[0].current_stock;

const decided = await decidePurchaseOrder(targetPo.id, 'APPROVED', 'Test approval');
assert.equal(decided.po.status, 'APPROVED');
const stockAfter = (await getEnrichedProducts({ search: firstItem.sku }))[0].current_stock;
assert.equal(stockAfter, stockBefore + firstItem.quantity, 'Stok wajib bertambah tepat sesuai kuantitas PO yang di-Approve');

// 5. Verify REJECTED PO never mutates stock
const draft2 = (await executeTool('draft_po', { skus: [firstItem.sku], notes: 'Test reject' })).result;
const po2 = draft2.created_pos[0];
const rejected = await decidePurchaseOrder(po2.id, 'REJECTED', 'Tidak jadi');
assert.equal(rejected.po.status, 'REJECTED');
assert.equal((await getEnrichedProducts({ search: firstItem.sku }))[0].current_stock, stockAfter, 'PO yang ditolak tidak boleh mengubah stok');

// 6. Verify execution traces are persisted
const traces = await getRecentTraces({ sessionId: 'TEST-SES', limit: 20 });
assert.ok(traces.length >= 3, 'Execution trace wajib tersimpan di database');

// 7. Larangan membuat PO dihormati
const noPo = await runAgentTurn({ message: 'jangan buat PO dulu, cek stok kritis saja', forceLocal: true });
assert.ok(!noPo.message.metadata.tools_used.some((t) => t.tool === 'draft_po'));

// 8. SKU yang masih PENDING tidak dipesan lagi
await resetDatabaseForSeed();
await executeTool('draft_po', { skus: ['SMB-001'] });
assert.equal((await executeTool('draft_po', { skus: ['SMB-001'] })).result.created_pos.length, 0);

// 9. Fallback setelah tool berjalan tidak mengulang aksi
await resetDatabaseForSeed();
const countPo = () => db.prepare('SELECT COUNT(*) AS c FROM purchase_orders').get().c;
const before = countPo();
const realFetch = globalThis.fetch;
process.env.GEMINI_API_KEY = 'kunci-uji';
let calls = 0;
globalThis.fetch = async () => (++calls === 1
  ? { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ functionCall: { name: 'draft_po', args: { max_items: 1 } } }] } }] }) }
  : { ok: false, status: 429, text: async () => 'quota' });
await runAgentTurn({ message: 'buatkan draft PO 1 item kritis' });
globalThis.fetch = realFetch;
assert.equal(countPo(), before + 1);

// 10. Gemini gagal: tidak ada jawaban template
await resetDatabaseForSeed();
globalThis.fetch = async () => ({ ok: false, status: 429, text: async () => 'quota' });
const gagal = await runAgentTurn({ message: 'audit stok kritis' });
globalThis.fetch = realFetch;
assert.ok(gagal.message.content.startsWith('Gemini sedang tidak bisa menjawab'));

// 11. Tautan unduhan tidak dobel walau model ikut menulisnya
let n = 0;
globalThis.fetch = async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [++n === 1
  ? { functionCall: { name: 'export_excel', args: { type: 'laporan' } } }
  : { text: 'Ringkasan stok.\n[Unduh File Excel](/api/export?type=laporan)' }] } }] }) });
const ekspor = await runAgentTurn({ message: 'buatkan laporan stok' });
globalThis.fetch = realFetch;
assert.equal(ekspor.message.content.split('/api/export').length - 1, 1);

// 12. Konsistensi rekomendasi jumlah pesanan = EOQ
assert.equal(metrics.recommended_order_qty, metrics.eoq, 'recommended_order_qty wajib konsisten dengan EOQ');
assert.equal(metrics.recommended_order_basis, 'EOQ');

// 13. CRUD produk & perhitungan ulang otomatis Safety Stock, ROP, EOQ
await resetDatabaseForSeed();
const created = await createProduct({
  sku: 'SMB-999',
  name: 'Beras Uji Organik 5kg',
  category: 'Sembako',
  unit: 'kg',
  supplier_id: 'SUP-01',
  unit_cost: 15000,
  current_stock: 10,
  avg_daily_demand: 20,
  demand_std_dev: 5,
  lead_time_days: 4,
  service_level: 0.95,
});
assert.equal(created.sku, 'SMB-999');
assert.equal(created.safety_stock, Math.ceil(1.645 * 5 * Math.sqrt(4)));
assert.equal(created.recommended_order_qty, created.eoq);
assert.equal((await getProductBySku('SMB-999')).name, 'Beras Uji Organik 5kg');

const updated = await updateProduct('SMB-999', {
  avg_daily_demand: 40,
  lead_time_days: 6,
  current_stock: 500,
});
assert.ok(updated.rop > created.rop, 'ROP harus dihitung ulang saat demand & lead time berubah');
assert.ok(updated.eoq > created.eoq, 'EOQ harus dihitung ulang saat demand berubah');

const deleted = await deleteProduct('SMB-999');
assert.equal(deleted.deleted_sku, 'SMB-999');
assert.equal(await getProductBySku('SMB-999'), null);

// Proteksi hapus produk yang tercatat di PO historis (MNM-021)
await assert.rejects(() => deleteProduct('MNM-021'), /Purchase Order/);

// 14. Respons Gemini bebas LaTeX mentah, tidak mengulang rumus kartu, dan maksimal 6 baris
let r = 0;
globalThis.fetch = async () => ({
  ok: true,
  json: async () => ({
    candidates: [
      {
        content: {
          parts: [
            ++r === 1
              ? { functionCall: { name: 'calculate_rop_eoq', args: { sku: 'SMB-001' } } }
              : {
                  text: [
                    'Stok Beras Ramos perlu segera dipesan.',
                    '$$EOQ = \\sqrt{\\frac{2DS}{H}}$$',
                    'Safety Stock = ceil(2.05 × 3.9 × √3) = 14',
                    'Rekomendasi pemesanan: 524 kg berdasarkan EOQ.',
                    'Baris 4 info tambahan.',
                    'Baris 5 info tambahan.',
                    'Baris 6 info tambahan.',
                    'Baris 7 tidak boleh muncul.',
                    'Baris 8 tidak boleh muncul.',
                  ].join('\n'),
                },
          ],
        },
      },
    ],
  }),
});
const geminiClean = await runAgentTurn({ message: 'hitung eoq SMB-001' });
globalThis.fetch = realFetch;
assert.ok(!geminiClean.message.content.includes('$$'), 'LaTeX $$ tidak boleh muncul');
assert.ok(!geminiClean.message.content.includes('\\sqrt'), 'LaTeX \\sqrt tidak boleh muncul');
assert.ok(!geminiClean.message.content.includes('\\frac'), 'LaTeX \\frac tidak boleh muncul');
assert.ok(!geminiClean.message.content.includes('Safety Stock = ceil'), 'Tidak boleh mengulang rumus kartu');
assert.ok(geminiClean.message.content.split('\n').filter(Boolean).length <= 6, 'Jawaban AI maksimal 6 baris');

// 15. Async Excel report & Vercel rewrite URL resolver
const xlsxBuf = await buildReport('kritis');
assert.ok(Buffer.isBuffer(xlsxBuf) && xlsxBuf.length > 500, 'File Excel harus valid dan tidak kosong');

const resolved = resolveRequestUrl({
  url: '/api/index.mjs?__path=products&sortBy=urgency&category=Sembako',
  headers: { host: 'example.vercel.app' },
});
assert.equal(resolved.pathname, '/api/products');
assert.equal(resolved.searchParams.get('sortBy'), 'urgency');
assert.equal(resolved.searchParams.get('category'), 'Sembako');
assert.equal(resolved.searchParams.get('__path'), null);

// Reset cleanly
await resetDatabaseForSeed();
console.log('ALL TESTS PASSED (100 SKU, CRUD, ROP/EOQ consistency, Gemini formatting, Multi-step Agent, HITL Approve/Reject, Excel, Vercel Router)!');
