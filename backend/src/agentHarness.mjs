import crypto from 'node:crypto';
import {
  getSessionById,
  insertMessage,
  insertSession,
  listMessagesBySession,
  listSessionRows,
  updateSessionById,
} from './db.mjs';
import { getFallbackChain, getGeminiApiKey } from './config.mjs';
import {
  TOOL_DECLARATIONS,
  appendTrace,
  executeTool,
  getEnrichedProducts,
} from './tools.mjs';

const CATEGORIES = ['Sembako', 'Minuman', 'Makanan', 'Kebersihan', 'Perlengkapan Rumah'];

function formatRupiah(num) {
  return 'Rp ' + Math.round(Number(num) || 0).toLocaleString('id-ID');
}

export async function ensureSession(sessionId, firstTitle = 'Sesi Audit Inventori') {
  const id = sessionId || `SES-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const existing = await getSessionById(id);
  if (existing) {
    return {
      ...existing,
      context: safeJson(existing.context_json, {}),
    };
  }
  const now = new Date().toISOString();
  const title = String(firstTitle).slice(0, 60);
  await insertSession({ id, title, context_json: '{}', created_at: now, updated_at: now });
  return { id, title, context: {}, created_at: now, updated_at: now };
}

export async function listSessions() {
  const rows = await listSessionRows(30);
  return rows.map((r) => ({ ...r, context: safeJson(r.context_json, {}) }));
}

export async function getSessionMessages(sessionId) {
  const rows = await listMessagesBySession(sessionId);
  return rows.map((m) => ({
    ...m,
    metadata: safeJson(m.metadata_json, {}),
  }));
}

export async function updateSessionContext(sessionId, patch) {
  const existing = await getSessionById(sessionId);
  const current = existing ? safeJson(existing.context_json, {}) : {};
  const merged = { ...current, ...patch };
  await updateSessionById(sessionId, {
    context_json: JSON.stringify(merged),
    updated_at: new Date().toISOString(),
  });
  return merged;
}

async function saveMessage(sessionId, role, content, metadata = {}) {
  const id = `MSG-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const createdAt = new Date().toISOString();
  await insertMessage({
    id,
    session_id: sessionId,
    role,
    content,
    metadata_json: JSON.stringify(metadata),
    created_at: createdAt,
  });
  await updateSessionById(sessionId, { updated_at: createdAt });
  return { id, session_id: sessionId, role, content, metadata, created_at: createdAt };
}

function safeJson(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

/* ======================== NLU & ENTITY EXTRACTION ======================== */

function extractCategory(text) {
  const lower = text.toLowerCase();
  if (lower.includes('perlengkapan') || lower.includes('rumah tangga') || lower.includes('alat rumah')) return 'Perlengkapan Rumah';
  for (const cat of CATEGORIES) {
    if (lower.includes(cat.toLowerCase())) return cat;
  }
  return null;
}

function extractSkus(text) {
  const matches = text.toUpperCase().match(/\b(?:SMB|MNM|MKN|KBR|PRM)-\d{3}\b/g);
  return matches ? [...new Set(matches)] : [];
}

async function extractProductQuery(text) {
  const products = await getEnrichedProducts();
  const lower = text.toLowerCase();
  let best = null;
  let bestScore = 0;

  for (const p of products) {
    const tokens = p.name
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !['ml', 'kg', 'pcs', 'pack', 'botol', 'pouch', 'dus', 'roll'].includes(t));
    let score = 0;
    for (const tok of tokens) {
      if (lower.includes(tok)) score += tok.length;
    }
    if (p.name.toLowerCase().length > 0 && lower.includes(p.name.toLowerCase())) score += 40;
    if (score > bestScore && score >= 5) {
      bestScore = score;
      best = p;
    }
  }
  return best;
}

function extractCount(text, fallback = 5) {
  const m = text.match(/\b(\d{1,2})\s*(?:item|sku|produk|teratas|pertama|paling)\b/i);
  if (m) return Math.min(12, Math.max(1, Number(m[1])));
  return fallback;
}

function extractPercentage(text) {
  const m = text.match(/([+-]?\d{1,3})\s*%/);
  if (!m) return null;
  const val = Number(m[1]);
  if (/(turun|kurang|drop|minus|-)/i.test(text) && val > 0) return -val;
  return val;
}

function extractDaysDelta(text) {
  const m = text.match(/(?:telat|terlambat|mundur|tambah|delay|naik)\s*(\d{1,2})\s*hari/i)
    || text.match(/(\d{1,2})\s*hari\s*(?:lebih\s*lama|telat|delay)/i);
  if (m) return Number(m[1]);
  return 0;
}

function extractServiceLevel(text) {
  const m = text.match(/service\s*level\s*(?:ke|jadi|=)?\s*(\d{2})\s*%?/i) || text.match(/(90|95|98|99)\s*%/);
  if (m && /service|sl|tingkat layanan/i.test(text)) {
    const n = Number(m[1]);
    if (n >= 80 && n <= 99) return n / 100;
  }
  return null;
}

/* ======================== BLOCK BUILDERS FROM TOOL OUTPUTS ======================== */

function buildBlocksFromResults(executed, extraFollowUps = []) {
  const blocks = [];
  let followUps = [...extraFollowUps];

  for (const item of executed) {
    const { tool, result } = item;
    if (tool === 'detect_stockout' && result?.items?.length) {
      blocks.push({
        type: 'kpi_strip',
        items: [
          { label: 'SKU Kritis', value: String(result.critical_count), tone: result.critical_count > 0 ? 'danger' : 'ok' },
          { label: 'Perlu Reorder', value: String(result.reorder_count), tone: result.reorder_count > 0 ? 'warn' : 'ok' },
          { label: 'Total Berisiko', value: String(result.total_at_risk), tone: 'info' },
          { label: 'Est. Anggaran EOQ', value: formatRupiah(result.estimated_total_restock_cost), tone: 'neutral' },
        ],
      });
      blocks.push({
        type: 'product_table',
        title: `SKU Berisiko Stockout (${result.category === 'ALL' ? 'Semua Kategori' : result.category})`,
        rows: result.items.slice(0, 8),
      });
      if (followUps.length === 0) {
        followUps.push(
          { label: 'Buatkan Draft PO untuk 5 SKU teratas', prompt: 'Buatkan draft PO untuk 5 item paling kritis tadi' },
          { label: 'Simulasi demand naik 30%', prompt: 'Bagaimana jika demand naik 30% dan supplier telat 2 hari?' },
          { label: 'Hitung rumus ROP/EOQ SKU #1', prompt: `Hitung detail Safety Stock, ROP, dan EOQ untuk ${result.items[0].sku}` }
        );
      }
    } else if (tool === 'calculate_rop_eoq' && result?.calculations?.length) {
      blocks.push({
        type: 'formula_cards',
        title: 'Perhitungan Deterministik Safety Stock, ROP & EOQ',
        cards: result.calculations,
      });
      if (followUps.length === 0) {
        const first = result.calculations[0];
        followUps.push(
          { label: `Draft PO untuk ${first.sku}`, prompt: `Buatkan draft PO untuk ${first.sku}` },
          { label: `Simulasi ${first.sku} demand +35%`, prompt: `Simulasi jika demand ${first.sku} naik 35%` },
          { label: 'Audit stok kritis lainnya', prompt: 'Audit seluruh stok kritis sekarang' }
        );
      }
    } else if (tool === 'simulate_what_if' && result?.impacted_items) {
      blocks.push({
        type: 'kpi_strip',
        items: [
          { label: 'Skenario Demand', value: `${result.scenario.demand_change_pct >= 0 ? '+' : ''}${result.scenario.demand_change_pct}%`, tone: result.scenario.demand_change_pct > 0 ? 'warn' : 'ok' },
          { label: 'Delay Lead Time', value: `+${result.scenario.lead_time_delta_days} hari`, tone: result.scenario.lead_time_delta_days > 0 ? 'warn' : 'neutral' },
          { label: 'SKU Baru Berisiko', value: String(result.newly_at_risk_count), tone: result.newly_at_risk_count > 0 ? 'danger' : 'ok' },
          { label: 'Dampak Tambahan EOQ', value: formatRupiah(result.extra_budget_impact), tone: 'info' },
        ],
      });
      if (result.impacted_items.length) {
        blocks.push({
          type: 'simulation_table',
          title: 'Perbandingan Baseline vs Simulasi',
          rows: result.impacted_items.slice(0, 8),
        });
      }
      if (followUps.length === 0) {
        followUps.push(
          { label: 'Buatkan Draft PO pencegahan', prompt: 'Buatkan draft PO untuk 5 SKU paling kritis saat ini' },
          { label: 'Cek supplier paling berisiko', prompt: 'Supplier mana yang paling berisiko dan berapa lead time-nya?' }
        );
      }
    } else if (tool === 'draft_po' && result?.created_pos?.length) {
      blocks.push({
        type: 'po_cards',
        title: 'Draft Purchase Order (Menunggu Persetujuan Anda)',
        orders: result.created_pos,
      });
      followUps.unshift(
        { label: 'Cek semua status PO', prompt: 'Tampilkan status semua Purchase Order saat ini' },
        { label: 'Evaluasi kesehatan stok', prompt: 'Analisis kesehatan stok per kategori dan overstock' }
      );
    } else if (tool === 'get_po_status' && result?.orders?.length) {
      blocks.push({
        type: 'po_cards',
        title: 'Daftar Purchase Order',
        orders: result.orders.slice(0, 6),
      });
    } else if (tool === 'analyze_category_health') {
      blocks.push({
        type: 'kpi_strip',
        items: [
          { label: 'Skor Kesehatan', value: `${result.health_score}/100`, tone: result.health_score >= 70 ? 'ok' : result.health_score >= 45 ? 'warn' : 'danger' },
          { label: 'Nilai Modal Stok', value: formatRupiah(result.total_stock_value), tone: 'info' },
          { label: 'Est. Anggaran Restok', value: formatRupiah(result.estimated_restock_budget), tone: 'warn' },
          { label: 'SKU Overstock', value: String(result.status_counts?.OVERSTOCK ?? 0), tone: 'neutral' },
        ],
      });
      if (result.categories?.length) {
        blocks.push({ type: 'category_bars', title: 'Kesehatan Inventori per Kategori', categories: result.categories });
      }
      if (followUps.length === 0) {
        followUps.push(
          { label: 'Audit detail stok kritis', prompt: 'Tampilkan daftar SKU kritis yang wajib segera dipesan' },
          { label: 'Simulasi kenaikan demand 30%', prompt: 'Bagaimana jika demand naik 30% minggu depan?' },
          { label: 'Bandingkan performa supplier', prompt: 'Bandingkan semua supplier dan risiko keterlambatannya' }
        );
      }
    } else if (tool === 'get_suppliers' && result?.suppliers?.length) {
      blocks.push({
        type: 'supplier_table',
        title: 'Evaluasi Supplier & Risiko Lead Time',
        suppliers: result.suppliers,
      });
    } else if (tool === 'read_inventory' && result?.items?.length) {
      blocks.push({
        type: 'product_table',
        title: `Data Inventori (${result.shown} dari ${result.total_matched} SKU cocok)`,
        rows: result.items.slice(0, 10),
      });
    }
  }

  // Deduplicate followUps and cap at 4
  const seen = new Set();
  const cleanFollowUps = [];
  for (const fu of followUps) {
    if (!fu?.label || seen.has(fu.label)) continue;
    seen.add(fu.label);
    cleanFollowUps.push(fu);
    if (cleanFollowUps.length >= 4) break;
  }

  return { blocks, followUps: cleanFollowUps };
}

/* ======================== LOCAL AGENTIC PLANNER (FALLBACK) ======================== */

async function planLocalSteps(message, context) {
  const lower = message.toLowerCase();
  const category = extractCategory(message);
  const explicitSkus = extractSkus(message);
  const matchedProduct = explicitSkus.length === 0 ? await extractProductQuery(message) : null;
  const plan = [];

  const wantsApprove = /\b(approve|setujui|acc|tolak|reject)\b/i.test(lower);
  // Buang frasa larangan ("jangan buat PO dulu") sebelum mendeteksi niat PO
  const poText = lower.replace(/\b(?:jangan|tidak usah|tidak perlu|gak usah|gak perlu|nggak usah|ga usah|belum perlu|tanpa)\b[^,.;!?]*?\b(?:po|purchase order|draft|pesan|order|restok)\b/g, ' ');
  const wantsDraftPO = /(buat(?:kan)?|bikin|draft|pesan|order|restok)\s*(?:.*?\bpo\b|.*?\bpurchase order\b|.*?\bitem\b|.*?\bsku\b|.*?\byang kritis\b)/i.test(poText)
    || /\bdraft\s*po\b/i.test(poText)
    || /\brestok\s+(?:segera|semua|kategori|yang)\b/i.test(poText);
  const wantsSim = /(simulasi|bagaimana jika|what[\s-]?if|andaikan|skenario|demand.*?(naik|turun)|telat|terlambat|delay)/i.test(lower);
  const wantsCalc = /(hitung|rumus|safety stock|\brop\b|\beoq\b|reorder point|detail perhitungan|berapa.*?(pesan|order))/i.test(lower);
  const wantsStockout = /(kritis|habis|stockout|menipis|audit|urgent|darurat|risiko|peringatan|alert|kosong|di bawah rop)/i.test(lower);
  const wantsHealth = /(kesehatan|evaluasi|ringkasan|overview|summary|overstock|modal tertahan|anggaran|budget|kategori)/i.test(lower);
  const wantsSupplier = /(supplier|pemasok|vendor|lead time|reliabilit)/i.test(lower);
  const wantsPOStatus = /(status po|cek po|daftar po|riwayat po|po pending|purchase order)/i.test(poText) && !wantsDraftPO;
  const wantsInventory = /(tampilkan|lihat|cari|cek stok|daftar produk|produk|stok )/i.test(lower);

  if (wantsApprove) {
    plan.push({
      tool: 'get_po_status',
      args: { status: 'PENDING' },
      reason: 'Guardrail HITL: menampilkan PO PENDING agar pengguna menyetujui langsung lewat tombol konfirmasi.',
    });
    return { intent: 'hitl_approval_guardrail', plan, category, explicitSkus, matchedProduct };
  }

  if (/(export|ekspor|excel|xlsx|unduh|download|laporan)/i.test(lower)) {
    const type = /kritis|habis|menipis/.test(lower) ? 'kritis' : /\bpo\b|purchase order/.test(lower) ? 'po' : /laporan/.test(lower) ? 'laporan' : 'stok';
    plan.push({ tool: 'export_excel', args: { type }, reason: 'Menyiapkan file Excel.' });
    return { intent: 'export_excel', plan, category, explicitSkus, matchedProduct };
  }

  if (wantsStockout) {
    plan.push({
      tool: 'detect_stockout',
      args: { category: category || 'ALL', include_reorder: true, limit: 10 },
      reason: `Mendeteksi SKU kritis & reorder${category ? ` pada kategori ${category}` : ''}.`,
    });
  }

  if (wantsHealth || (!wantsStockout && !wantsCalc && !wantsSim && !wantsDraftPO && !wantsSupplier && !wantsPOStatus && !wantsInventory)) {
    plan.push({
      tool: 'analyze_category_health',
      args: { focus: lower.includes('overstock') ? 'overstock' : lower.includes('anggaran') || lower.includes('budget') ? 'budget' : 'all' },
      reason: 'Menganalisis skor kesehatan toko, nilai modal stok, dan anomali per kategori.',
    });
  }

  if (wantsSim) {
    const demandPct = extractPercentage(message) ?? (lower.includes('turun') ? -20 : 30);
    const ltDelta = extractDaysDelta(message);
    const sl = extractServiceLevel(message);
    const targetSku = explicitSkus[0] || matchedProduct?.sku || null;
    plan.push({
      tool: 'simulate_what_if',
      args: {
        demand_change_pct: demandPct,
        lead_time_delta_days: ltDelta,
        service_level: sl,
        category: category || (targetSku ? null : context.lastCategory || 'ALL'),
        sku: targetSku,
      },
      reason: `Menjalankan simulasi what-if (demand ${demandPct >= 0 ? '+' : ''}${demandPct}%, lead time +${ltDelta} hari).`,
    });
  }

  if (wantsCalc) {
    const targetSku = explicitSkus[0] || matchedProduct?.sku || (/\btadi\b|\bteratas\b|\b#1\b/i.test(lower) ? context.lastSkus?.[0] : null);
    plan.push({
      tool: 'calculate_rop_eoq',
      args: {
        sku: targetSku || undefined,
        query: !targetSku && matchedProduct ? matchedProduct.name : undefined,
        category: !targetSku && category ? category : undefined,
        service_level: extractServiceLevel(message) || undefined,
      },
      reason: 'Menghitung Safety Stock, ROP, dan EOQ secara deterministik beserta rumus.',
    });
  }

  if (wantsSupplier) {
    plan.push({
      tool: 'get_suppliers',
      args: {},
      reason: 'Mengambil data 6 supplier, lead time, reliability score, dan risiko SKU.',
    });
  }

  if (wantsPOStatus) {
    const status = lower.includes('approved') || lower.includes('disetujui')
      ? 'APPROVED'
      : lower.includes('reject') || lower.includes('ditolak')
      ? 'REJECTED'
      : lower.includes('pending')
      ? 'PENDING'
      : 'ALL';
    plan.push({
      tool: 'get_po_status',
      args: { status },
      reason: `Memeriksa daftar Purchase Order (${status}).`,
    });
  }

  if (wantsDraftPO) {
    const count = extractCount(message, 5);
    const useContextSkus = explicitSkus.length === 0 && !matchedProduct && /(tadi|tersebut|di atas|barusan)/i.test(lower) && context.lastSkus?.length;
    const skus = explicitSkus.length > 0
      ? explicitSkus
      : matchedProduct
      ? [matchedProduct.sku]
      : useContextSkus
      ? context.lastSkus.slice(0, count)
      : [];
    plan.push({
      tool: 'draft_po',
      args: {
        skus: skus.length ? skus : undefined,
        category: skus.length ? undefined : category || context.lastCategory || undefined,
        max_items: count,
        notes: `Dibuat oleh AI Agent atas permintaan: "${message.slice(0, 80)}"`,
      },
      reason: skus.length
        ? `Membuat Draft PO (PENDING) untuk ${skus.length} SKU pilihan: ${skus.join(', ')}.`
        : `Membuat Draft PO (PENDING) otomatis untuk ${count} SKU paling kritis.`,
    });
  }

  if (wantsInventory && !wantsStockout && !wantsCalc && !wantsDraftPO && !wantsSim) {
    plan.push({
      tool: 'read_inventory',
      args: {
        category: category || 'ALL',
        status: lower.includes('overstock') ? 'OVERSTOCK' : lower.includes('aman') || lower.includes('safe') ? 'SAFE' : lower.includes('kritis') ? 'CRITICAL' : 'ALL',
        search: matchedProduct ? matchedProduct.name.split(' ').slice(0, 2).join(' ') : explicitSkus[0] || '',
        limit: 12,
      },
      reason: 'Membaca data inventori SQLite sesuai filter pengguna.',
    });
  }

  // Deduplicate by tool name
  const uniquePlan = [];
  const seen = new Set();
  for (const step of plan) {
    if (!seen.has(step.tool)) {
      seen.add(step.tool);
      uniquePlan.push(step);
    }
  }

  return { intent: uniquePlan.map((s) => s.tool).join('+'), plan: uniquePlan, category, explicitSkus, matchedProduct };
}

function synthesizeLocalResponse(message, planned, executed) {
  const parts = [];
  const isGreeting = /^(halo|hai|hi|hello|selamat|p\b|pagi|siang|sore|malam|bisa apa|help|bantuan)/i.test(message.trim());

  if (planned.intent === 'export_excel') return 'File Excel sudah siap diunduh.';

  if (planned.intent === 'hitl_approval_guardrail') {
    const res = executed[0]?.result;
    parts.push('Demi keamanan data, perubahan stok hanya dilakukan setelah Anda menyetujui PO secara langsung.');
    if (res?.orders?.length) {
      parts.push(`Ada **${res.orders.length} PO** berstatus PENDING. Silakan pilih **Approve** atau **Reject** pada kartu di bawah.`);
    } else {
      parts.push('Saat ini belum ada PO yang menunggu persetujuan.');
    }
    return parts.join('\n');
  }

  if (isGreeting) {
    const health = executed.find((e) => e.tool === 'analyze_category_health')?.result;
    parts.push('Halo! Saya siap membantu memantau stok, menganalisis kebutuhan restok, dan membuat Draft PO.');
    if (health) {
      parts.push(
        `Saat ini skor kesehatan stok **${health.health_score}/100** dengan **${health.status_counts.CRITICAL}** SKU kritis dan **${health.status_counts.REORDER}** SKU perlu dipesan ulang.`
      );
      parts.push(`Perkiraan anggaran restok berdasarkan EOQ: **${formatRupiah(health.estimated_restock_budget)}**.`);
    }
    return parts.join('\n');
  }

  for (const item of executed) {
    const { tool, result } = item;
    if (tool === 'detect_stockout') {
      parts.push(
        `Ditemukan **${result.total_at_risk} SKU berisiko** (**${result.critical_count} kritis**, **${result.reorder_count} perlu reorder**) dengan perkiraan anggaran EOQ **${formatRupiah(result.estimated_total_restock_cost)}**.`
      );
      if (result.items?.length) {
        const top3 = result.items
          .slice(0, 3)
          .map((i) => `**${i.name}** (sisa ~${i.days_of_supply} hari, saran pesan ${i.eoq} ${i.unit} sesuai EOQ)`)
          .join('; ');
        parts.push(`Prioritas utama: ${top3}.`);
      }
    } else if (tool === 'calculate_rop_eoq') {
      const c = result.calculations?.[0];
      if (c) {
        const statusText =
          c.status === 'OUT_OF_STOCK' || c.status === 'CRITICAL'
            ? 'perlu segera dipesan'
            : c.status === 'REORDER'
            ? 'sudah waktunya dipesan ulang'
            : c.status === 'OVERSTOCK'
            ? 'berlebih'
            : 'masih aman';
        parts.push(
          `Stok **${c.name}** saat ini **${c.current_stock} ${c.unit}** (${statusText}, cukup sekitar **${c.days_of_supply} hari**).`
        );
        parts.push(
          `Rekomendasi pemesanan adalah **${c.eoq} ${c.unit}** berdasarkan nilai EOQ (estimasi ${formatRupiah(c.eoq * c.unit_cost)}). Detail angka lengkap ada pada kartu di bawah.`
        );
      }
    } else if (tool === 'simulate_what_if') {
      const s = result.scenario;
      parts.push(
        `Pada skenario demand ${s.demand_change_pct >= 0 ? '+' : ''}${s.demand_change_pct}% dan delay +${s.lead_time_delta_days} hari, ada **${result.newly_at_risk_count} SKU baru** yang ikut berisiko (total **${result.total_at_risk_after_sim} SKU**).`
      );
      parts.push(`Tambahan kebutuhan modal berdasarkan EOQ sekitar **${formatRupiah(result.extra_budget_impact)}**.`);
    } else if (tool === 'draft_po') {
      if (result.created_pos?.length) {
        const list = result.created_pos.map((po) => `${po.id} (${formatRupiah(po.total_amount)})`).join(', ');
        parts.push(`**${result.created_count} Draft PO** berhasil dibuat berdasarkan EOQ: ${list}.`);
        parts.push('Stok belum berubah sampai Anda menekan **Approve** pada kartu PO di bawah.');
      } else {
        parts.push(result.message || 'Tidak ada SKU yang memerlukan Draft PO baru saat ini.');
      }
    } else if (tool === 'analyze_category_health') {
      const worst = [...(result.categories || [])].sort(
        (a, b) => b.critical_count + b.reorder_count - (a.critical_count + a.reorder_count)
      )[0];
      parts.push(
        `Skor kesehatan stok saat ini **${result.health_score}/100** dengan nilai stok **${formatRupiah(result.total_stock_value)}**.`
      );
      if (worst) {
        parts.push(
          `Kategori paling perlu perhatian adalah **${worst.category}** (${worst.critical_count} kritis, ${worst.reorder_count} reorder).`
        );
      }
    } else if (tool === 'get_suppliers') {
      const riskiest = [...result.suppliers].sort(
        (a, b) => b.lead_time_days - a.lead_time_days || a.reliability_score - b.reliability_score
      )[0];
      parts.push(
        `Supplier dengan risiko waktu kirim tertinggi adalah **${riskiest.name}** (lead time ${riskiest.lead_time_days} hari, ${riskiest.at_risk_count} SKU berisiko).`
      );
    } else if (tool === 'get_po_status') {
      parts.push(
        `Status PO saat ini: **${result.pending_count} PENDING**, **${result.approved_count} APPROVED**, dan **${result.rejected_count} REJECTED**.`
      );
    } else if (tool === 'read_inventory') {
      parts.push(`Menampilkan **${result.shown}** dari **${result.total_matched} SKU** sesuai pencarian Anda.`);
    }
  }

  return enforceMaxLines(parts.join('\n') || 'Analisis selesai. Silakan tinjau ringkasan pada kartu di bawah.');
}

/* ======================== GEMINI API FUNCTION CALLING ======================== */

async function callGeminiWithTools({ model, apiKey, history, userMessage, executed, emit, sessionId, turnId, stepCounter }) {
  const systemInstruction = {
    parts: [
      {
        text: `Anda adalah asisten inventori minimarket yang ramah, ringkas, dan menggunakan bahasa Indonesia yang sederhana serta natural.
Aturan WAJIB:
1. Selalu panggil tool deterministik untuk data stok, kalkulasi Safety Stock/ROP/EOQ, simulasi what-if, dan Draft PO. JANGAN PERNAH menebak atau mengarang angka.
2. KONSISTENSI PESANAN: Rekomendasi jumlah pemesanan WAJIB sama persis dengan nilai "eoq" (dan "recommended_order_qty") dari hasil tool backend, serta sebutkan dasarnya "berdasarkan EOQ".
3. BATASAN FORMAT: Jawab MAKSIMAL 6 baris singkat. Gunakan bahasa biasa yang mudah dipahami.
4. DILARANG menulis rumus LaTeX apa pun (tanpa simbol $, $$, \\times, \\sqrt, \\frac, \\lceil, \\rceil, atau blok matematika mentah).
5. JANGAN mengulang rincian rumus/perhitungan Safety Stock, ROP, atau EOQ karena sudah tampil lengkap pada kartu di bawah jawaban Anda. Cukup jelaskan inti kondisi stok, rekomendasi tindakan, dan jumlah pesanan EOQ.
6. Human-in-the-Loop: draft_po hanya membuat PO PENDING; stok hanya bertambah setelah manusia menyetujui. Jangan panggil draft_po jika pengguna melarang atau belum meminta PO.
7. Untuk export atau laporan, panggil export_excel lalu tulis ringkasan singkat. Jangan menulis tautan unduhan; sistem menambahkannya otomatis.`,
      },
    ],
  };

  const contents = [];
  for (const m of history.slice(-8)) {
    contents.push({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: stripExportLinks(m.content) || '-' }],
    });
  }
  contents.push({ role: 'user', parts: [{ text: userMessage }] });

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  for (let round = 0; round < 4; round += 1) {
    const reqStart = Date.now();
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction,
        contents,
        tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
        generationConfig: { temperature: 0.8 },
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Gemini ${model} HTTP ${res.status}: ${errText.slice(0, 180)}`);
    }

    const payload = await res.json();
    const candidate = payload?.candidates?.[0];
    const parts = candidate?.content?.parts || [];
    const fnCalls = parts.filter((p) => p.functionCall);

    if (fnCalls.length === 0) {
      const text = parts.map((p) => p.text || '').join('\n').trim();
      await appendTrace({
        sessionId,
        turnId,
        stepIndex: stepCounter.next(),
        eventType: 'llm_synthesis',
        modelUsed: model,
        input: { round, message_preview: userMessage.slice(0, 100) },
        output: { reply_length: text.length },
        durationMs: Date.now() - reqStart,
        status: 'ok',
      });
      return text || '';
    }

    // Preserve model turn with functionCall parts
    contents.push({ role: 'model', parts });
    const responseParts = [];

    for (const fcPart of fnCalls) {
      const { name, args = {} } = fcPart.functionCall;
      const stepIdx = stepCounter.next();
      emit('tool_start', { step_index: stepIdx, tool: name, args, model });
      const exec = await executeTool(name, args);
      executed.push(exec);
      const trace = await appendTrace({
        sessionId,
        turnId,
        stepIndex: stepIdx,
        eventType: 'tool_call',
        toolName: name,
        modelUsed: model,
        input: args,
        output: summarizeOutputForTrace(name, exec.result),
        durationMs: exec.duration_ms,
        status: 'ok',
      });
      emit('tool_result', { step_index: stepIdx, tool: name, duration_ms: exec.duration_ms, summary: summarizeOutputForTrace(name, exec.result), trace });
      responseParts.push({ functionResponse: { name, response: { result: exec.result } } });
    }

    contents.push({ role: 'user', parts: responseParts });
  }

  return '';
}

function summarizeOutputForTrace(toolName, result) {
  if (!result || typeof result !== 'object') return result;
  if (toolName === 'detect_stockout') {
    return { critical_count: result.critical_count, reorder_count: result.reorder_count, total_at_risk: result.total_at_risk, top_skus: result.items?.slice(0, 4).map((i) => i.sku) };
  }
  if (toolName === 'calculate_rop_eoq') {
    return { count: result.count, preview: result.calculations?.slice(0, 3).map((c) => ({ sku: c.sku, ss: c.safety_stock, rop: c.rop, eoq: c.eoq })) };
  }
  if (toolName === 'simulate_what_if') {
    return { scenario: result.scenario, newly_at_risk_count: result.newly_at_risk_count, extra_budget_impact: result.extra_budget_impact };
  }
  if (toolName === 'draft_po') {
    return { created_count: result.created_count, total_amount: result.total_amount, po_ids: result.created_pos?.map((o) => o.id) };
  }
  if (toolName === 'analyze_category_health') {
    return { health_score: result.health_score, status_counts: result.status_counts };
  }
  if (toolName === 'read_inventory') {
    return { total_matched: result.total_matched, shown: result.shown };
  }
  if (toolName === 'get_po_status') {
    return { pending_count: result.pending_count, approved_count: result.approved_count, rejected_count: result.rejected_count };
  }
  if (toolName === 'get_suppliers') {
    return { count: result.suppliers?.length };
  }
  return result;
}

/* ======================== MAIN AGENTIC TURN RUNNER ======================== */

const stripExportLinks = (text) =>
  text.replace(/^.*\[[^\]]*\]\([^)]*\/api\/export[^)]*\).*$\n?/gm, '').replace(/\n{3,}/g, '\n\n').trim();

function stripLatexAndFormulas(text) {
  let s = String(text || '');
  // Remove display math blocks $$...$$ and \[...\]
  s = s.replace(/\$\$[\s\S]*?\$\$/g, ' ');
  s = s.replace(/\\\[[\s\S]*?\\\]/g, ' ');
  // Unwrap inline math $...$ and \(...\)
  s = s.replace(/\$([^$\n]+)\$/g, '$1');
  s = s.replace(/\\\(([^)]+)\\\)/g, '$1');
  // Replace common LaTeX commands with plain readable text
  s = s
    .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '$1 / $2')
    .replace(/\\sqrt\{([^{}]+)\}/g, '√($1)')
    .replace(/\\text\{([^{}]+)\}/g, '$1')
    .replace(/\\mathbf\{([^{}]+)\}/g, '$1')
    .replace(/\\mathrm\{([^{}]+)\}/g, '$1')
    .replace(/\\times/g, '×')
    .replace(/\\cdot/g, '×')
    .replace(/\\div/g, '/')
    .replace(/\\approx/g, '≈')
    .replace(/\\le(?:q)?/g, '≤')
    .replace(/\\ge(?:q)?/g, '≥')
    .replace(/\\neq/g, '≠')
    .replace(/\\lceil|\\rceil|\\lfloor|\\rfloor|\\left|\\right/g, '')
    .replace(/\\[a-zA-Z]+/g, '')
    .replace(/[{}]/g, '');
  return s;
}

function enforceMaxLines(text, maxLines = 6) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
    .filter(Boolean);
  return lines.slice(0, maxLines).join('\n');
}

function cleanAiResponse(text, executed = []) {
  let cleaned = stripExportLinks(stripLatexAndFormulas(text));
  const hasFormulaCards = executed.some((e) => e.tool === 'calculate_rop_eoq');
  if (hasFormulaCards) {
    cleaned = cleaned
      .split(/\r?\n/)
      .filter((line) => !/^\s*(?:[-*•]\s*)?(?:\*\*)?(?:safety\s*stock|ss|rop|reorder\s*point|eoq)\s*(?:\([^)]*\))?\s*[:=]\s*(?:ceil|√|sqrt|\d+\s*[×x*])/i.test(line))
      .join('\n');
  }
  return enforceMaxLines(cleaned, 6);
}

export async function runAgentTurn({ sessionId, message, forceLocal = false, emit = () => {} }) {
  const turnStart = Date.now();
  const turnId = `TRN-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const session = await ensureSession(sessionId, message);
  const history = await getSessionMessages(session.id);

  await saveMessage(session.id, 'user', message, { turn_id: turnId });

  let stepIdx = 0;
  const stepCounter = { next: () => ++stepIdx };
  const executed = [];
  const chain = getFallbackChain();
  const apiKey = forceLocal ? '' : getGeminiApiKey();

  let modelUsed = 'deterministic-fallback';
  let fallbackReason = null;
  let replyText = '';
  const planNotes = [];

  emit('start', { session_id: session.id, turn_id: turnId, chain, has_api_key: Boolean(apiKey) });

  // Attempt Gemini models in fallback chain first when API key is configured
  if (apiKey) {
    for (const candidateModel of chain) {
      if (candidateModel === 'deterministic-fallback') break;
      try {
        emit('plan', { model: candidateModel, summary: `Menghubungi ${candidateModel} untuk perencanaan & function calling...` });
        replyText = await callGeminiWithTools({
          model: candidateModel,
          apiKey,
          history,
          userMessage: message,
          executed,
          emit,
          sessionId: session.id,
          turnId,
          stepCounter,
        });
        modelUsed = candidateModel;
        break;
      } catch (err) {
        fallbackReason = err.message;
        const trace = await appendTrace({
          sessionId: session.id,
          turnId,
          stepIndex: stepCounter.next(),
          eventType: 'model_fallback',
          modelUsed: candidateModel,
          input: { next_in_chain: true },
          output: { error: err.message },
          durationMs: 0,
          status: 'fallback',
        });
        emit('fallback', { failed_model: candidateModel, reason: err.message, trace });
        // Tool sudah berjalan: jangan ulangi dari awal agar tidak ada aksi ganda.
        if (executed.length > 0) break;
      }
    }
  } else {
    fallbackReason = forceLocal
      ? 'Mode Local Agentic Engine dipilih pengguna.'
      : 'GEMINI_API_KEY belum diisi — menggunakan Local Agentic Deterministic Engine.';
  }

  // Fallback to smart multi-step deterministic engine if no Gemini model succeeded
  // Di luar mode lokal, jawaban hanya boleh dari Gemini (tanpa teks template)
  if (!replyText && !forceLocal) {
    modelUsed = 'gemini-unavailable';
    const done = executed.length ? ` Aksi yang sudah dijalankan: ${executed.map((e) => e.tool).join(', ')}.` : '';
    replyText = apiKey
      ? `Gemini sedang tidak bisa menjawab. Coba lagi sebentar.${done}`
      : 'GEMINI_API_KEY belum diisi, jadi Gemini belum bisa menjawab.';
  }

  if (!replyText) {
    modelUsed = 'deterministic-fallback';
    const planned = await planLocalSteps(message, session.context);
    for (const p of planned.plan) planNotes.push(p.reason);

    const planTrace = await appendTrace({
      sessionId: session.id,
      turnId,
      stepIndex: stepCounter.next(),
      eventType: 'agent_plan',
      modelUsed,
      input: { message, context_skus: session.context.lastSkus || [] },
      output: { intent: planned.intent, steps: planned.plan.map((s) => ({ tool: s.tool, reason: s.reason })) },
      durationMs: 2,
      status: 'ok',
    });
    emit('plan', { model: modelUsed, intent: planned.intent, steps: planned.plan, fallback_reason: fallbackReason, trace: planTrace });

    for (const step of planned.plan) {
      const idx = stepCounter.next();
      emit('tool_start', { step_index: idx, tool: step.tool, args: step.args, reason: step.reason, model: modelUsed });
      const exec = await executeTool(step.tool, step.args);
      executed.push(exec);
      const summary = summarizeOutputForTrace(step.tool, exec.result);
      const trace = await appendTrace({
        sessionId: session.id,
        turnId,
        stepIndex: idx,
        eventType: 'tool_call',
        toolName: step.tool,
        modelUsed,
        input: step.args,
        output: summary,
        durationMs: exec.duration_ms,
        status: 'ok',
      });
      emit('tool_result', { step_index: idx, tool: step.tool, duration_ms: exec.duration_ms, summary, trace });
    }

    replyText = synthesizeLocalResponse(message, planned, executed);
  }

  // Bersihkan LaTeX, hindari pengulangan rumus kartu, dan batasi maksimal 6 baris
  replyText = cleanAiResponse(replyText, executed);

  // Tautan unduhan ditambahkan oleh kode, bukan ditulis model
  for (const e of executed.filter((x) => x.tool === 'export_excel')) {
    replyText += `\n\n[Unduh Excel (${e.result.type})](${e.result.download_url})`;
  }

  // Update conversational memory
  const memoryPatch = {};
  const stockoutRes = executed.find((e) => e.tool === 'detect_stockout')?.result;
  if (stockoutRes?.items?.length) {
    memoryPatch.lastSkus = stockoutRes.items.map((i) => i.sku);
    if (stockoutRes.category && stockoutRes.category !== 'ALL') memoryPatch.lastCategory = stockoutRes.category;
  }
  const calcRes = executed.find((e) => e.tool === 'calculate_rop_eoq')?.result;
  if (calcRes?.calculations?.length) {
    memoryPatch.lastSkus = calcRes.calculations.map((c) => c.sku);
  }
  const poRes = executed.find((e) => e.tool === 'draft_po')?.result;
  if (poRes?.created_pos?.length) {
    memoryPatch.lastPOIds = poRes.created_pos.map((o) => o.id);
  }
  if (Object.keys(memoryPatch).length > 0) {
    await updateSessionContext(session.id, memoryPatch);
  }

  const { blocks, followUps } = buildBlocksFromResults(executed);
  const totalMs = Date.now() - turnStart;
  const toolsUsed = executed.map((e) => ({ tool: e.tool, duration_ms: e.duration_ms }));

  const assistantMsg = await saveMessage(session.id, 'assistant', replyText, {
    turn_id: turnId,
    model_used: modelUsed,
    fallback_reason: fallbackReason,
    tools_used: toolsUsed,
    plan_notes: planNotes,
    duration_ms: totalMs,
    blocks,
    follow_ups: followUps,
  });

  emit('done', {
    session_id: session.id,
    turn_id: turnId,
    model_used: modelUsed,
    duration_ms: totalMs,
    message: assistantMsg,
  });

  return {
    session_id: session.id,
    turn_id: turnId,
    model_used: modelUsed,
    duration_ms: totalMs,
    message: assistantMsg,
  };
}
