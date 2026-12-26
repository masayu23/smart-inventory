import crypto from 'node:crypto';
import {
  countTraces,
  createPurchaseOrdersBatch,
  decidePurchaseOrderAtomic,
  deleteProductBySku,
  findSkusByPrefix,
  getNextPoSequence,
  getPendingPoSkus,
  getPoIdsReferencingSku,
  getPoSummaryStats,
  getProductRow,
  getProductRowWithSupplier,
  getPurchaseOrderItemsByPoIds,
  getSupplierById,
  insertProduct,
  insertTrace,
  listProductsWithSuppliers,
  listPurchaseOrderRows,
  listSuppliers,
  queryTraces,
  updateProductBySku,
} from './db.mjs';

const Z_SCORES = [
  [0.99, 2.33],
  [0.98, 2.05],
  [0.95, 1.645],
  [0.90, 1.28],
  [0.85, 1.04],
  [0.80, 0.84],
];

export function zScoreForServiceLevel(serviceLevel) {
  const sl = Number(serviceLevel) || 0.95;
  for (const [threshold, z] of Z_SCORES) {
    if (sl >= threshold) return z;
  }
  return 1.28;
}

/**
 * Deterministic inventory math:
 * - Safety Stock = ceil(Z * demand_std_dev * sqrt(lead_time_days))
 * - ROP = ceil(avg_daily_demand * lead_time_days + safety_stock)
 * - Annual Demand = avg_daily_demand * 365
 * - Holding Cost per unit/year = unit_cost * holding_cost_rate
 * - EOQ = ceil(sqrt((2 * Annual Demand * ordering_cost) / holding_cost_per_unit))
 */
export function computeInventoryMetrics(product, overrides = {}) {
  const avgDailyDemand = Number(overrides.avg_daily_demand ?? product.avg_daily_demand);
  const demandStdDev = Number(overrides.demand_std_dev ?? product.demand_std_dev);
  const leadTimeDays = Math.max(1, Number(overrides.lead_time_days ?? product.lead_time_days));
  const serviceLevel = Math.min(0.99, Math.max(0.8, Number(overrides.service_level ?? product.service_level ?? 0.95)));
  const unitCost = Number(overrides.unit_cost ?? product.unit_cost);
  const orderingCost = Number(overrides.ordering_cost ?? product.ordering_cost ?? 50000);
  const holdingCostRate = Number(overrides.holding_cost_rate ?? product.holding_cost_rate ?? 0.2);
  const currentStock = Number(overrides.current_stock ?? product.current_stock);

  const zScore = zScoreForServiceLevel(serviceLevel);
  const safetyStock = Math.ceil(zScore * demandStdDev * Math.sqrt(leadTimeDays));
  const rop = Math.ceil(avgDailyDemand * leadTimeDays + safetyStock);
  const annualDemand = avgDailyDemand * 365;
  const holdingCostPerUnit = Math.max(1, unitCost * holdingCostRate);
  const eoq = Math.max(1, Math.ceil(Math.sqrt((2 * annualDemand * orderingCost) / holdingCostPerUnit)));
  const daysOfSupply = avgDailyDemand > 0 ? Math.round((currentStock / avgDailyDemand) * 10) / 10 : 999;
  const stockValue = Math.round(currentStock * unitCost);
  const maxRecommended = rop + eoq;

  let status = 'SAFE';
  if (currentStock <= 0) status = 'OUT_OF_STOCK';
  else if (currentStock <= safetyStock) status = 'CRITICAL';
  else if (currentStock <= rop) status = 'REORDER';
  else if (currentStock > maxRecommended * 1.35) status = 'OVERSTOCK';

  const urgencyScore = Math.max(
    0,
    Math.round(((rop - currentStock) / Math.max(1, rop)) * 100) + (status === 'CRITICAL' ? 40 : status === 'OUT_OF_STOCK' ? 80 : 0)
  );

  return {
    z_score: zScore,
    safety_stock: safetyStock,
    rop,
    eoq,
    annual_demand: Math.round(annualDemand),
    holding_cost_per_unit: Math.round(holdingCostPerUnit),
    days_of_supply: daysOfSupply,
    stock_value: stockValue,
    recommended_order_qty: eoq,
    recommended_order_basis: 'EOQ',
    status,
    urgency_score: urgencyScore,
    deficit_to_rop: Math.max(0, rop - currentStock),
  };
}

const VALID_CATEGORIES = ['Sembako', 'Minuman', 'Makanan', 'Kebersihan', 'Perlengkapan Rumah'];
const CATEGORY_PREFIX = {
  Sembako: 'SMB',
  Minuman: 'MNM',
  Makanan: 'MKN',
  Kebersihan: 'KBR',
  'Perlengkapan Rumah': 'PRM',
};

function makeHttpError(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

async function generateNextSku(category) {
  const prefix = CATEGORY_PREFIX[category] || 'PRD';
  const rows = await findSkusByPrefix(prefix);
  let maxNum = 0;
  for (const r of rows) {
    const m = String(r.sku).match(/-(\d+)$/);
    if (m) maxNum = Math.max(maxNum, Number(m[1]));
  }
  return `${prefix}-${String(maxNum + 1).padStart(3, '0')}`;
}

export async function getProductBySku(sku) {
  const norm = String(sku || '').toUpperCase().trim();
  if (!norm) return null;
  const row = await getProductRowWithSupplier(norm);
  if (!row) return null;
  return { ...row, ...computeInventoryMetrics(row) };
}

export async function createProduct(payload = {}) {
  const name = String(payload.name || '').trim();
  const category = String(payload.category || '').trim();
  const unit = String(payload.unit || 'pcs').trim();
  const supplierId = String(payload.supplier_id || '').trim();

  if (!name) throw makeHttpError('Nama produk wajib diisi.', 400);
  if (!VALID_CATEGORIES.includes(category)) {
    throw makeHttpError(`Kategori harus salah satu dari: ${VALID_CATEGORIES.join(', ')}.`, 400);
  }
  if (!unit) throw makeHttpError('Satuan unit wajib diisi.', 400);

  const supplier = await getSupplierById(supplierId);
  if (!supplier) throw makeHttpError('Supplier tidak valid atau tidak ditemukan.', 400);

  const unitCost = Number(payload.unit_cost);
  if (!Number.isFinite(unitCost) || unitCost <= 0) {
    throw makeHttpError('Harga beli (unit cost) harus lebih dari 0.', 400);
  }

  const sellingPriceRaw = payload.selling_price !== undefined && payload.selling_price !== '' ? Number(payload.selling_price) : null;
  const sellingPrice = sellingPriceRaw !== null && Number.isFinite(sellingPriceRaw) && sellingPriceRaw > 0
    ? Math.round(sellingPriceRaw)
    : Math.round((unitCost * 1.22) / 100) * 100;

  const currentStock = Number(payload.current_stock ?? 0);
  if (!Number.isFinite(currentStock) || currentStock < 0) {
    throw makeHttpError('Stok saat ini tidak boleh negatif.', 400);
  }

  const avgDailyDemand = Number(payload.avg_daily_demand);
  if (!Number.isFinite(avgDailyDemand) || avgDailyDemand <= 0) {
    throw makeHttpError('Rata-rata permintaan harian harus lebih dari 0.', 400);
  }

  const stdDevRaw = payload.demand_std_dev !== undefined && payload.demand_std_dev !== '' ? Number(payload.demand_std_dev) : null;
  const demandStdDev = stdDevRaw !== null && Number.isFinite(stdDevRaw) && stdDevRaw >= 0
    ? Math.round(stdDevRaw * 10) / 10
    : Math.max(1, Math.round(avgDailyDemand * 0.25 * 10) / 10);

  const leadTimeDays = payload.lead_time_days !== undefined && payload.lead_time_days !== ''
    ? Math.max(1, Math.round(Number(payload.lead_time_days)))
    : supplier.lead_time_days;

  const serviceLevel = payload.service_level !== undefined && payload.service_level !== ''
    ? Math.min(0.99, Math.max(0.8, Number(payload.service_level)))
    : 0.95;

  const orderingCost = payload.ordering_cost !== undefined && payload.ordering_cost !== ''
    ? Math.max(1, Number(payload.ordering_cost))
    : (category === 'Sembako' ? 75000 : 50000);

  const holdingCostRate = payload.holding_cost_rate !== undefined && payload.holding_cost_rate !== ''
    ? Math.min(1, Math.max(0.01, Number(payload.holding_cost_rate)))
    : 0.2;

  let sku = String(payload.sku || '').toUpperCase().trim();
  if (!sku) {
    sku = await generateNextSku(category);
  }

  const existing = await getProductRow(sku);
  if (existing) throw makeHttpError(`SKU "${sku}" sudah ada di database.`, 409);

  const now = new Date().toISOString();
  await insertProduct({
    sku,
    name,
    category,
    unit,
    supplier_id: supplierId,
    unit_cost: Math.round(unitCost),
    selling_price: sellingPrice,
    current_stock: Math.round(currentStock),
    avg_daily_demand: Math.round(avgDailyDemand * 10) / 10,
    demand_std_dev: demandStdDev,
    lead_time_days: leadTimeDays,
    service_level: serviceLevel,
    ordering_cost: orderingCost,
    holding_cost_rate: holdingCostRate,
    last_restocked_at: now,
    updated_at: now,
  });

  return getProductBySku(sku);
}

export async function updateProduct(sku, payload = {}) {
  const normSku = String(sku || '').toUpperCase().trim();
  const existing = await getProductRow(normSku);
  if (!existing) throw makeHttpError(`Produk dengan SKU "${normSku}" tidak ditemukan.`, 404);

  const name = payload.name !== undefined ? String(payload.name).trim() : existing.name;
  const category = payload.category !== undefined ? String(payload.category).trim() : existing.category;
  const unit = payload.unit !== undefined ? String(payload.unit).trim() : existing.unit;
  const supplierId = payload.supplier_id !== undefined ? String(payload.supplier_id).trim() : existing.supplier_id;

  if (!name) throw makeHttpError('Nama produk tidak boleh kosong.', 400);
  if (!VALID_CATEGORIES.includes(category)) {
    throw makeHttpError(`Kategori harus salah satu dari: ${VALID_CATEGORIES.join(', ')}.`, 400);
  }
  if (!unit) throw makeHttpError('Satuan unit tidak boleh kosong.', 400);

  const supplier = await getSupplierById(supplierId);
  if (!supplier) throw makeHttpError('Supplier tidak valid atau tidak ditemukan.', 400);

  const unitCost = payload.unit_cost !== undefined ? Number(payload.unit_cost) : existing.unit_cost;
  if (!Number.isFinite(unitCost) || unitCost <= 0) {
    throw makeHttpError('Harga beli (unit cost) harus lebih dari 0.', 400);
  }

  const sellingPrice = payload.selling_price !== undefined ? Number(payload.selling_price) : existing.selling_price;
  if (!Number.isFinite(sellingPrice) || sellingPrice < 0) {
    throw makeHttpError('Harga jual tidak boleh negatif.', 400);
  }

  const currentStock = payload.current_stock !== undefined ? Number(payload.current_stock) : existing.current_stock;
  if (!Number.isFinite(currentStock) || currentStock < 0) {
    throw makeHttpError('Stok saat ini tidak boleh negatif.', 400);
  }

  const avgDailyDemand = payload.avg_daily_demand !== undefined ? Number(payload.avg_daily_demand) : existing.avg_daily_demand;
  if (!Number.isFinite(avgDailyDemand) || avgDailyDemand <= 0) {
    throw makeHttpError('Rata-rata permintaan harian harus lebih dari 0.', 400);
  }

  const demandStdDev = payload.demand_std_dev !== undefined ? Number(payload.demand_std_dev) : existing.demand_std_dev;
  if (!Number.isFinite(demandStdDev) || demandStdDev < 0) {
    throw makeHttpError('Standar deviasi demand tidak boleh negatif.', 400);
  }

  const leadTimeDays = payload.lead_time_days !== undefined ? Math.max(1, Math.round(Number(payload.lead_time_days))) : existing.lead_time_days;
  const serviceLevel = payload.service_level !== undefined ? Math.min(0.99, Math.max(0.8, Number(payload.service_level))) : existing.service_level;
  const orderingCost = payload.ordering_cost !== undefined ? Math.max(1, Number(payload.ordering_cost)) : existing.ordering_cost;
  const holdingCostRate = payload.holding_cost_rate !== undefined ? Math.min(1, Math.max(0.01, Number(payload.holding_cost_rate))) : existing.holding_cost_rate;

  const now = new Date().toISOString();
  await updateProductBySku(normSku, {
    name,
    category,
    unit,
    supplier_id: supplierId,
    unit_cost: Math.round(unitCost),
    selling_price: Math.round(sellingPrice),
    current_stock: Math.round(currentStock),
    avg_daily_demand: Math.round(avgDailyDemand * 10) / 10,
    demand_std_dev: Math.round(demandStdDev * 10) / 10,
    lead_time_days: leadTimeDays,
    service_level: serviceLevel,
    ordering_cost: orderingCost,
    holding_cost_rate: holdingCostRate,
    updated_at: now,
  });

  return getProductBySku(normSku);
}

export async function deleteProduct(sku) {
  const normSku = String(sku || '').toUpperCase().trim();
  const existing = await getProductRow(normSku);
  if (!existing) throw makeHttpError(`Produk dengan SKU "${normSku}" tidak ditemukan.`, 404);

  const refs = await getPoIdsReferencingSku(normSku);
  if (refs.length > 0) {
    const ids = refs.join(', ');
    throw makeHttpError(
      `Produk "${existing.name}" (${normSku}) tidak dapat dihapus karena masih tercatat pada Purchase Order: ${ids}.`,
      409
    );
  }

  await deleteProductBySku(normSku);
  return { deleted_sku: normSku, deleted_name: existing.name };
}

export async function getEnrichedProducts({ category, status, search, supplierId, sortBy } = {}) {
  const rows = await listProductsWithSuppliers();

  let enriched = rows.map((row) => ({
    ...row,
    ...computeInventoryMetrics(row),
  }));

  if (category && category !== 'ALL') {
    const c = category.toLowerCase();
    enriched = enriched.filter((p) => p.category.toLowerCase() === c);
  }
  if (supplierId && supplierId !== 'ALL') {
    enriched = enriched.filter((p) => p.supplier_id === supplierId);
  }
  if (status && status !== 'ALL') {
    const s = status.toUpperCase();
    if (s === 'LOW' || s === 'AT_RISK') {
      enriched = enriched.filter((p) => ['OUT_OF_STOCK', 'CRITICAL', 'REORDER'].includes(p.status));
    } else {
      enriched = enriched.filter((p) => p.status === s);
    }
  }
  if (search && search.trim()) {
    const q = search.trim().toLowerCase();
    enriched = enriched.filter(
      (p) =>
        p.sku.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.supplier_name.toLowerCase().includes(q)
    );
  }

  if (sortBy === 'urgency') {
    enriched.sort((a, b) => b.urgency_score - a.urgency_score || a.days_of_supply - b.days_of_supply);
  } else if (sortBy === 'value') {
    enriched.sort((a, b) => b.stock_value - a.stock_value);
  } else if (sortBy === 'days_of_supply') {
    enriched.sort((a, b) => a.days_of_supply - b.days_of_supply);
  } else if (sortBy === 'demand') {
    enriched.sort((a, b) => b.avg_daily_demand - a.avg_daily_demand);
  }

  return enriched;
}

export async function getDashboardSummary() {
  const [products, poStats, traceCount] = await Promise.all([
    getEnrichedProducts(),
    getPoSummaryStats(),
    countTraces(),
  ]);

  const statusCounts = { OUT_OF_STOCK: 0, CRITICAL: 0, REORDER: 0, SAFE: 0, OVERSTOCK: 0 };
  const categoryMap = new Map();
  let totalValue = 0;
  let totalUnits = 0;

  for (const p of products) {
    statusCounts[p.status] = (statusCounts[p.status] || 0) + 1;
    totalValue += p.stock_value;
    totalUnits += p.current_stock;
    if (!categoryMap.has(p.category)) {
      categoryMap.set(p.category, {
        category: p.category,
        sku_count: 0,
        critical_count: 0,
        reorder_count: 0,
        overstock_count: 0,
        safe_count: 0,
        stock_value: 0,
        avg_days_of_supply: 0,
        _dosSum: 0,
      });
    }
    const c = categoryMap.get(p.category);
    c.sku_count += 1;
    c.stock_value += p.stock_value;
    c._dosSum += p.days_of_supply;
    if (p.status === 'CRITICAL' || p.status === 'OUT_OF_STOCK') c.critical_count += 1;
    else if (p.status === 'REORDER') c.reorder_count += 1;
    else if (p.status === 'OVERSTOCK') c.overstock_count += 1;
    else c.safe_count += 1;
  }

  const categories = Array.from(categoryMap.values()).map(({ _dosSum, ...rest }) => ({
    ...rest,
    avg_days_of_supply: Math.round((_dosSum / Math.max(1, rest.sku_count)) * 10) / 10,
  }));

  const urgentItems = [...products]
    .filter((p) => ['OUT_OF_STOCK', 'CRITICAL', 'REORDER'].includes(p.status))
    .sort((a, b) => b.urgency_score - a.urgency_score)
    .slice(0, 8);

  const estimatedRestockBudget = products
    .filter((p) => ['OUT_OF_STOCK', 'CRITICAL', 'REORDER'].includes(p.status))
    .reduce((sum, p) => sum + p.eoq * p.unit_cost, 0);

  return {
    total_skus: products.length,
    total_units: totalUnits,
    total_stock_value: Math.round(totalValue),
    estimated_restock_budget: Math.round(estimatedRestockBudget),
    status_counts: statusCounts,
    pending_po_count: poStats.pendingCount,
    pending_po_amount: Math.round(poStats.pendingAmount),
    approved_po_count: poStats.approvedCount,
    approved_po_amount: Math.round(poStats.approvedAmount),
    trace_count: traceCount,
    health_score: Math.max(
      0,
      Math.min(
        100,
        Math.round(
          100 -
            (statusCounts.OUT_OF_STOCK * 5 +
              statusCounts.CRITICAL * 2.5 +
              statusCounts.REORDER * 1.1 +
              statusCounts.OVERSTOCK * 0.4)
        )
      )
    ),
    categories,
    urgent_items: urgentItems,
  };
}

export async function listPurchaseOrders() {
  const orders = await listPurchaseOrderRows();
  const itemMap = await getPurchaseOrderItemsByPoIds(orders.map((o) => o.id));
  return orders.map((po) => ({
    ...po,
    items: itemMap.get(po.id) || [],
  }));
}

export async function decidePurchaseOrder(poId, decision, note = '') {
  const normDecision = String(decision || '').toUpperCase();
  if (!['APPROVED', 'REJECTED'].includes(normDecision)) {
    throw makeHttpError('Keputusan harus APPROVED atau REJECTED.', 400);
  }

  const stockChanges = await decidePurchaseOrderAtomic(poId, normDecision, note);
  const allOrders = await listPurchaseOrders();
  const updated = allOrders.find((o) => o.id === poId);
  return { po: updated, stock_changes: stockChanges };
}

export async function appendTrace({ sessionId, turnId, stepIndex, eventType, toolName = null, modelUsed = null, input = null, output = null, durationMs = 0, status = 'ok' }) {
  const trace = {
    id: `TRC-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    session_id: sessionId || 'default',
    turn_id: turnId || 'manual',
    step_index: stepIndex ?? 0,
    event_type: eventType,
    tool_name: toolName,
    model_used: modelUsed,
    input_json: input !== null ? JSON.stringify(input) : null,
    output_json: output !== null ? JSON.stringify(output) : null,
    duration_ms: Math.max(0, Math.round(durationMs)),
    status,
    created_at: new Date().toISOString(),
  };

  await insertTrace(trace);
  return trace;
}

export async function getRecentTraces({ sessionId, limit = 80 } = {}) {
  const rows = await queryTraces({ sessionId, limit });
  return rows.map((r) => ({
    ...r,
    input: r.input_json ? safeParseJson(r.input_json) : null,
    output: r.output_json ? safeParseJson(r.output_json) : null,
  }));
}

function safeParseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/* ======================== DETERMINISTIC TOOL REGISTRY ======================== */

export const TOOL_DECLARATIONS = [
  {
    name: 'read_inventory',
    description: 'Membaca daftar produk dari database SQLite dengan filter kategori, status stok, pencarian nama/SKU, atau supplier.',
    parameters: {
      type: 'OBJECT',
      properties: {
        category: { type: 'STRING', description: 'Filter kategori: Sembako, Minuman, Makanan, Kebersihan, Perlengkapan Rumah, atau ALL.' },
        status: { type: 'STRING', description: 'Filter status: CRITICAL, REORDER, OVERSTOCK, SAFE, LOW, atau ALL.' },
        search: { type: 'STRING', description: 'Kata kunci nama produk atau kode SKU (mis. Beras, SMB-001).' },
        limit: { type: 'INTEGER', description: 'Maksimal item yang dikembalikan (default 12).' },
      },
    },
  },
  {
    name: 'detect_stockout',
    description: 'Mendeteksi SKU yang berisiko habis (OUT_OF_STOCK, CRITICAL di bawah Safety Stock, atau REORDER di bawah ROP), diurutkan berdasarkan urgensi.',
    parameters: {
      type: 'OBJECT',
      properties: {
        category: { type: 'STRING', description: 'Opsional filter kategori.' },
        include_reorder: { type: 'BOOLEAN', description: 'True untuk menyertakan item status REORDER selain CRITICAL.' },
        limit: { type: 'INTEGER', description: 'Jumlah maksimum item (default 10).' },
      },
    },
  },
  {
    name: 'calculate_rop_eoq',
    description: 'Menghitung Safety Stock, Reorder Point (ROP), EOQ, Days of Supply, dan rekomendasi jumlah pesan secara deterministik untuk 1 SKU atau kategori.',
    parameters: {
      type: 'OBJECT',
      properties: {
        sku: { type: 'STRING', description: 'Kode SKU spesifik (mis. SMB-001).' },
        query: { type: 'STRING', description: 'Nama produk jika SKU tidak diketahui (mis. Beras Pandan).' },
        category: { type: 'STRING', description: 'Kategori jika ingin ringkasan perhitungan beberapa item teratas.' },
        service_level: { type: 'NUMBER', description: 'Opsional target service level (0.85 - 0.99).' },
      },
    },
  },
  {
    name: 'simulate_what_if',
    description: 'Menjalankan simulasi skenario what-if (kenaikan demand %, keterlambatan lead time supplier, perubahan service level) dan membandingkan dampak ROP/EOQ/stok kritis.',
    parameters: {
      type: 'OBJECT',
      properties: {
        demand_change_pct: { type: 'NUMBER', description: 'Perubahan permintaan harian dalam persen, mis. 30 berarti +30%.' },
        lead_time_delta_days: { type: 'INTEGER', description: 'Tambahan atau pengurangan hari lead time supplier, mis. 2.' },
        service_level: { type: 'NUMBER', description: 'Opsional service level simulasi (0.90, 0.95, 0.98, 0.99).' },
        category: { type: 'STRING', description: 'Opsional filter kategori.' },
        sku: { type: 'STRING', description: 'Opsional SKU spesifik.' },
      },
    },
  },
  {
    name: 'analyze_category_health',
    description: 'Menganalisis kesehatan stok per kategori, anomali overstock, nilai modal tertahan, dan estimasi anggaran restok.',
    parameters: {
      type: 'OBJECT',
      properties: {
        focus: { type: 'STRING', description: 'all, overstock, atau budget.' },
      },
    },
  },
  {
    name: 'draft_po',
    description: 'Membuat Draft Purchase Order (status PENDING, wajib disetujui manusia sebelum stok bertambah) berdasarkan SKU yang dipilih atau otomatis dari item paling kritis.',
    parameters: {
      type: 'OBJECT',
      properties: {
        skus: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Daftar kode SKU yang akan dibuatkan Draft PO.',
        },
        category: { type: 'STRING', description: 'Jika skus kosong, otomatis pilih item kritis di kategori ini.' },
        max_items: { type: 'INTEGER', description: 'Jumlah maksimum item jika otomatis memilih (default 5).' },
        notes: { type: 'STRING', description: 'Catatan untuk Purchase Order.' },
      },
    },
  },
  {
    name: 'get_po_status',
    description: 'Melihat daftar Purchase Order yang PENDING, APPROVED, atau REJECTED beserta ringkasan nilainya.',
    parameters: {
      type: 'OBJECT',
      properties: {
        status: { type: 'STRING', description: 'ALL, PENDING, APPROVED, atau REJECTED.' },
      },
    },
  },
  {
    name: 'get_suppliers',
    description: 'Menampilkan daftar 6 supplier beserta lead time, reliability score, dan jumlah SKU berisiko pada masing-masing supplier.',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
  {
    name: 'export_excel',
    description: 'Membuat file Excel untuk diunduh pengguna. Pakai saat pengguna minta export, unduh, Excel, atau laporan.',
    parameters: {
      type: 'OBJECT',
      properties: { type: { type: 'STRING', description: 'laporan (lengkap), stok, kritis, atau po' } },
    },
  },
];

export async function executeTool(toolName, args = {}) {
  const started = Date.now();
  let result;

  switch (toolName) {
    case 'read_inventory': {
      const limit = Math.min(30, Math.max(1, Number(args.limit) || 12));
      const all = await getEnrichedProducts({
        category: args.category,
        status: args.status,
        search: args.search,
        sortBy: 'urgency',
      });
      result = {
        total_matched: all.length,
        shown: Math.min(limit, all.length),
        items: all.slice(0, limit).map((p) => ({
          sku: p.sku,
          name: p.name,
          category: p.category,
          supplier_name: p.supplier_name,
          current_stock: p.current_stock,
          unit: p.unit,
          safety_stock: p.safety_stock,
          rop: p.rop,
          eoq: p.eoq,
          days_of_supply: p.days_of_supply,
          unit_cost: p.unit_cost,
          stock_value: p.stock_value,
          status: p.status,
        })),
      };
      break;
    }

    case 'detect_stockout': {
      const includeReorder = args.include_reorder !== false;
      const limit = Math.min(25, Math.max(1, Number(args.limit) || 10));
      const matched = (await getEnrichedProducts({ category: args.category, sortBy: 'urgency' })).filter((p) =>
        includeReorder
          ? ['OUT_OF_STOCK', 'CRITICAL', 'REORDER'].includes(p.status)
          : ['OUT_OF_STOCK', 'CRITICAL'].includes(p.status)
      );
      const criticalCount = matched.filter((p) => ['OUT_OF_STOCK', 'CRITICAL'].includes(p.status)).length;
      const reorderCount = matched.filter((p) => p.status === 'REORDER').length;
      const totalEstimatedCost = matched.reduce((sum, p) => sum + p.eoq * p.unit_cost, 0);

      result = {
        category: args.category || 'ALL',
        critical_count: criticalCount,
        reorder_count: reorderCount,
        total_at_risk: matched.length,
        estimated_total_restock_cost: Math.round(totalEstimatedCost),
        items: matched.slice(0, limit).map((p) => ({
          sku: p.sku,
          name: p.name,
          category: p.category,
          supplier_id: p.supplier_id,
          supplier_name: p.supplier_name,
          current_stock: p.current_stock,
          unit: p.unit,
          safety_stock: p.safety_stock,
          rop: p.rop,
          eoq: p.eoq,
          deficit_to_rop: p.deficit_to_rop,
          days_of_supply: p.days_of_supply,
          unit_cost: p.unit_cost,
          estimated_po_cost: Math.round(p.eoq * p.unit_cost),
          status: p.status,
          urgency_score: p.urgency_score,
        })),
      };
      break;
    }

    case 'calculate_rop_eoq': {
      const all = await getEnrichedProducts({ category: args.category, sortBy: 'urgency' });
      let targets = [];
      if (args.sku) {
        const skuUp = String(args.sku).toUpperCase().trim();
        targets = all.filter((p) => p.sku === skuUp);
      }
      if (targets.length === 0 && args.query) {
        const q = String(args.query).toLowerCase().trim();
        targets = all.filter((p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)).slice(0, 3);
      }
      if (targets.length === 0) {
        targets = all.slice(0, 5);
      }

      const calculations = targets.map((p) => {
        const sl = args.service_level ? Number(args.service_level) : p.service_level;
        const m = computeInventoryMetrics(p, { service_level: sl });
        return {
          sku: p.sku,
          name: p.name,
          category: p.category,
          supplier_name: p.supplier_name,
          unit: p.unit,
          unit_cost: p.unit_cost,
          current_stock: p.current_stock,
          avg_daily_demand: p.avg_daily_demand,
          demand_std_dev: p.demand_std_dev,
          lead_time_days: p.lead_time_days,
          service_level: sl,
          ordering_cost: p.ordering_cost,
          holding_cost_rate: p.holding_cost_rate,
          ...m,
          formulas: {
            safety_stock: `ceil(${m.z_score} × ${p.demand_std_dev} × √${p.lead_time_days}) = ${m.safety_stock}`,
            rop: `ceil(${p.avg_daily_demand} × ${p.lead_time_days} + ${m.safety_stock}) = ${m.rop}`,
            eoq: `ceil(√(2 × ${m.annual_demand} × ${p.ordering_cost} / ${m.holding_cost_per_unit})) = ${m.eoq}`,
          },
        };
      });

      result = { count: calculations.length, calculations };
      break;
    }

    case 'simulate_what_if': {
      const demandChangePct = Number(args.demand_change_pct ?? 25);
      const leadTimeDelta = Number(args.lead_time_delta_days ?? 0);
      const factor = Math.max(0.2, 1 + demandChangePct / 100);
      const baseList = await getEnrichedProducts({ category: args.category, sortBy: 'urgency' });
      const targets = args.sku ? baseList.filter((p) => p.sku === String(args.sku).toUpperCase()) : baseList;

      let newlyAtRisk = 0;
      let totalExtraBudget = 0;
      const impacted = [];

      for (const p of targets) {
        const simMetrics = computeInventoryMetrics(p, {
          avg_daily_demand: p.avg_daily_demand * factor,
          demand_std_dev: p.demand_std_dev * Math.sqrt(factor),
          lead_time_days: Math.max(1, p.lead_time_days + leadTimeDelta),
          service_level: args.service_level ?? p.service_level,
        });
        const wasSafe = ['SAFE', 'OVERSTOCK'].includes(p.status);
        const nowAtRisk = ['OUT_OF_STOCK', 'CRITICAL', 'REORDER'].includes(simMetrics.status);
        if (wasSafe && nowAtRisk) newlyAtRisk += 1;
        if (simMetrics.rop > p.rop) {
          totalExtraBudget += (simMetrics.eoq - p.eoq) * p.unit_cost;
        }
        if (nowAtRisk || args.sku) {
          impacted.push({
            sku: p.sku,
            name: p.name,
            category: p.category,
            current_stock: p.current_stock,
            unit: p.unit,
            base_rop: p.rop,
            sim_rop: simMetrics.rop,
            base_eoq: p.eoq,
            sim_eoq: simMetrics.eoq,
            base_dos: p.days_of_supply,
            sim_dos: simMetrics.days_of_supply,
            base_status: p.status,
            sim_status: simMetrics.status,
            newly_at_risk: wasSafe && nowAtRisk,
          });
        }
      }

      impacted.sort((a, b) => Number(b.newly_at_risk) - Number(a.newly_at_risk) || a.sim_dos - b.sim_dos);
      result = {
        scenario: {
          demand_change_pct: demandChangePct,
          lead_time_delta_days: leadTimeDelta,
          service_level: args.service_level ?? null,
          category: args.category || 'ALL',
          sku: args.sku || null,
        },
        total_analyzed: targets.length,
        newly_at_risk_count: newlyAtRisk,
        total_at_risk_after_sim: impacted.filter((i) => ['OUT_OF_STOCK', 'CRITICAL', 'REORDER'].includes(i.sim_status)).length,
        extra_budget_impact: Math.round(Math.max(0, totalExtraBudget)),
        impacted_items: impacted.slice(0, 10),
      };
      break;
    }

    case 'analyze_category_health': {
      const [summary, overstockList] = await Promise.all([
        getDashboardSummary(),
        getEnrichedProducts({ status: 'OVERSTOCK', sortBy: 'value' }),
      ]);
      const overstockItems = overstockList.slice(0, 8);
      result = {
        focus: args.focus || 'all',
        health_score: summary.health_score,
        total_stock_value: summary.total_stock_value,
        estimated_restock_budget: summary.estimated_restock_budget,
        status_counts: summary.status_counts,
        categories: summary.categories,
        overstock_items: overstockItems.map((p) => ({
          sku: p.sku,
          name: p.name,
          category: p.category,
          current_stock: p.current_stock,
          rop: p.rop,
          days_of_supply: p.days_of_supply,
          stock_value: p.stock_value,
        })),
      };
      break;
    }

    case 'draft_po': {
      const maxItems = Math.min(12, Math.max(1, Number(args.max_items) || 5));
      const [all, pending] = await Promise.all([
        getEnrichedProducts({ category: args.category, sortBy: 'urgency' }),
        getPendingPoSkus(),
      ]);
      let selected = [];

      if (Array.isArray(args.skus) && args.skus.length > 0) {
        const want = new Set(args.skus.map((s) => String(s).toUpperCase().trim()));
        selected = all.filter((p) => want.has(p.sku) && !pending.has(p.sku));
      } else {
        selected = all
          .filter((p) => ['OUT_OF_STOCK', 'CRITICAL', 'REORDER'].includes(p.status) && !pending.has(p.sku))
          .slice(0, maxItems);
      }

      if (selected.length === 0) {
        result = { created_pos: [], message: 'Tidak ada Draft PO baru: SKU yang diminta tidak memerlukan PO atau sudah punya PO berstatus PENDING.' };
        break;
      }

      // Group selected items by supplier so each PO belongs cleanly to 1 supplier
      const bySupplier = new Map();
      for (const p of selected) {
        if (!bySupplier.has(p.supplier_id)) bySupplier.set(p.supplier_id, []);
        bySupplier.get(p.supplier_id).push(p);
      }

      let poSeq = await getNextPoSequence();
      const now = new Date().toISOString();
      const entries = [];

      for (const [supplierId, items] of bySupplier.entries()) {
        const poId = `PO-2026-${String(poSeq).padStart(4, '0')}`;
        poSeq += 1;
        const totalAmount = Math.round(items.reduce((sum, p) => sum + p.eoq * p.unit_cost, 0));
        entries.push({
          po: {
            id: poId,
            supplier_id: supplierId,
            status: 'PENDING',
            total_amount: totalAmount,
            notes: args.notes || `Draft otomatis berdasarkan ROP/EOQ (${items.length} SKU)`,
            created_by: 'AI Agent',
            created_at: now,
          },
          items: items.map((p) => ({
            po_id: poId,
            sku: p.sku,
            product_name: p.name,
            quantity: p.eoq,
            unit_cost: p.unit_cost,
            subtotal: Math.round(p.eoq * p.unit_cost),
            rop_snapshot: p.rop,
            eoq_snapshot: p.eoq,
          })),
        });
      }

      const createdIds = await createPurchaseOrdersBatch(entries);
      const allPos = await listPurchaseOrders();
      const createdPOs = allPos.filter((o) => createdIds.includes(o.id));
      result = {
        created_count: createdPOs.length,
        total_amount: createdPOs.reduce((s, o) => s + o.total_amount, 0),
        requires_human_approval: true,
        created_pos: createdPOs,
      };
      break;
    }

    case 'get_po_status': {
      const orders = await listPurchaseOrders();
      const status = String(args.status || 'ALL').toUpperCase();
      const filtered = status === 'ALL' ? orders : orders.filter((o) => o.status === status);
      result = {
        total_orders: filtered.length,
        pending_count: orders.filter((o) => o.status === 'PENDING').length,
        approved_count: orders.filter((o) => o.status === 'APPROVED').length,
        rejected_count: orders.filter((o) => o.status === 'REJECTED').length,
        orders: filtered.slice(0, 10),
      };
      break;
    }

    case 'get_suppliers': {
      const [suppliers, products] = await Promise.all([listSuppliers(), getEnrichedProducts()]);
      result = {
        suppliers: suppliers.map((s) => {
          const mine = products.filter((p) => p.supplier_id === s.id);
          return {
            ...s,
            sku_count: mine.length,
            at_risk_count: mine.filter((p) => ['OUT_OF_STOCK', 'CRITICAL', 'REORDER'].includes(p.status)).length,
            total_stock_value: Math.round(mine.reduce((sum, p) => sum + p.stock_value, 0)),
          };
        }),
      };
      break;
    }

    case 'export_excel': {
      const type = ['laporan', 'stok', 'kritis', 'po'].includes(args.type) ? args.type : 'laporan';
      result = { type, download_url: `/api/export?type=${type}`, summary: await getDashboardSummary() };
      break;
    }
    default:
      throw new Error(`Tool tidak dikenal: ${toolName}`);
  }

  return { tool: toolName, duration_ms: Date.now() - started, result };
}
