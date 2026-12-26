import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import {
  DB_PATH,
  LOG_DIR,
  TRACE_LOG_PATH,
  getSupabaseConfig,
  isServerless,
  isSupabaseEnabled,
} from './config.mjs';
import { SUPPLIERS, buildSeedProducts } from './seedData.mjs';

let sqliteDb = null;
let supabaseClient = null;
let supabaseClientKey = '';

export function isUsingSupabase() {
  return isSupabaseEnabled();
}

export function getDbProvider() {
  return isSupabaseEnabled() ? 'supabase' : 'sqlite';
}

function getSupabase() {
  const cfg = getSupabaseConfig();
  if (!cfg) {
    throw new Error('Konfigurasi SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belum diisi.');
  }
  const cacheKey = `${cfg.url}|${cfg.key}`;
  if (!supabaseClient || supabaseClientKey !== cacheKey) {
    supabaseClient = createClient(cfg.url, cfg.key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    supabaseClientKey = cacheKey;
  }
  return supabaseClient;
}

function throwIfError(error, context = 'Database error') {
  if (!error) return;
  const err = new Error(error.message || context);
  if (error.code === '23505') err.statusCode = 409;
  throw err;
}

/* ======================== LOCAL SQLITE FALLBACK ======================== */

async function getSqliteDb() {
  if (sqliteDb) return sqliteDb;
  const { DatabaseSync } = await import('node:sqlite');
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  if (!isServerless()) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
  }

  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS suppliers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category_focus TEXT NOT NULL,
      lead_time_days INTEGER NOT NULL,
      reliability_score REAL NOT NULL,
      phone TEXT NOT NULL,
      email TEXT NOT NULL,
      city TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      sku TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      unit TEXT NOT NULL,
      supplier_id TEXT NOT NULL,
      unit_cost REAL NOT NULL,
      selling_price REAL NOT NULL,
      current_stock INTEGER NOT NULL,
      avg_daily_demand REAL NOT NULL,
      demand_std_dev REAL NOT NULL,
      lead_time_days INTEGER NOT NULL,
      service_level REAL NOT NULL DEFAULT 0.95,
      ordering_cost REAL NOT NULL DEFAULT 50000,
      holding_cost_rate REAL NOT NULL DEFAULT 0.20,
      last_restocked_at TEXT,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (supplier_id) REFERENCES suppliers(id)
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id TEXT PRIMARY KEY,
      supplier_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('PENDING', 'APPROVED', 'REJECTED')),
      total_amount REAL NOT NULL,
      notes TEXT,
      created_by TEXT NOT NULL DEFAULT 'AI Agent',
      created_at TEXT NOT NULL,
      decided_at TEXT,
      decision_note TEXT,
      FOREIGN KEY (supplier_id) REFERENCES suppliers(id)
    );

    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      po_id TEXT NOT NULL,
      sku TEXT NOT NULL,
      product_name TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unit_cost REAL NOT NULL,
      subtotal REAL NOT NULL,
      rop_snapshot INTEGER NOT NULL,
      eoq_snapshot INTEGER NOT NULL,
      FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE CASCADE,
      FOREIGN KEY (sku) REFERENCES products(sku)
    );

    CREATE TABLE IF NOT EXISTS execution_traces (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      turn_id TEXT NOT NULL,
      step_index INTEGER NOT NULL,
      event_type TEXT NOT NULL,
      tool_name TEXT,
      model_used TEXT,
      input_json TEXT,
      output_json TEXT,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ok',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_sessions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      context_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
    );
  `);

  const supCount = db.prepare('SELECT COUNT(*) AS cnt FROM suppliers').get().cnt;
  if (supCount === 0) {
    const insertSup = db.prepare(`
      INSERT INTO suppliers (id, name, category_focus, lead_time_days, reliability_score, phone, email, city)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const s of SUPPLIERS) {
      insertSup.run(s.id, s.name, s.category_focus, s.lead_time_days, s.reliability_score, s.phone, s.email, s.city);
    }
  }

  const prodCount = db.prepare('SELECT COUNT(*) AS cnt FROM products').get().cnt;
  if (prodCount === 0) {
    seedSqliteProductsAndSamplePO(db);
  }

  sqliteDb = db;
  return db;
}

function seedSqliteProductsAndSamplePO(db) {
  const products = buildSeedProducts(new Date().toISOString());
  const insertProd = db.prepare(`
    INSERT INTO products (
      sku, name, category, unit, supplier_id, unit_cost, selling_price,
      current_stock, avg_daily_demand, demand_std_dev, lead_time_days,
      service_level, ordering_cost, holding_cost_rate, last_restocked_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN');
  try {
    for (const p of products) {
      insertProd.run(
        p.sku,
        p.name,
        p.category,
        p.unit,
        p.supplier_id,
        p.unit_cost,
        p.selling_price,
        p.current_stock,
        p.avg_daily_demand,
        p.demand_std_dev,
        p.lead_time_days,
        p.service_level,
        p.ordering_cost,
        p.holding_cost_rate,
        p.last_restocked_at,
        p.updated_at
      );
    }

    db.prepare(`
      INSERT INTO purchase_orders (id, supplier_id, status, total_amount, notes, created_by, created_at, decided_at, decision_note)
      VALUES (?, ?, 'APPROVED', ?, ?, 'AI Agent', ?, ?, ?)
    `).run(
      'PO-2026-0001',
      'SUP-03',
      2520000,
      'Restok rutin minuman fast-moving minggu lalu',
      new Date(Date.now() - 6 * 86400000).toISOString(),
      new Date(Date.now() - 5 * 86400000).toISOString(),
      'Disetujui manajer gudang'
    );
    db.prepare(`
      INSERT INTO purchase_order_items (po_id, sku, product_name, quantity, unit_cost, subtotal, rop_snapshot, eoq_snapshot)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run('PO-2026-0001', 'MNM-021', 'Air Mineral Botol 600ml', 60, 42000, 2520000, 62, 131);

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export async function getDb() {
  if (isSupabaseEnabled()) return getSupabase();
  return getSqliteDb();
}

export async function resetDatabaseForSeed() {
  if (isSupabaseEnabled()) {
    throw new Error('resetDatabaseForSeed tidak diizinkan saat terhubung ke Supabase.');
  }
  const db = await getSqliteDb();
  db.exec(
    'DELETE FROM purchase_order_items; DELETE FROM purchase_orders; DELETE FROM chat_messages; DELETE FROM chat_sessions; DELETE FROM execution_traces; DELETE FROM products;'
  );
  seedSqliteProductsAndSamplePO(db);
  return {
    suppliers: db.prepare('SELECT COUNT(*) AS cnt FROM suppliers').get().cnt,
    products: db.prepare('SELECT COUNT(*) AS cnt FROM products').get().cnt,
  };
}

/* ======================== SUPPLIERS ======================== */

export async function listSuppliers() {
  if (isSupabaseEnabled()) {
    const { data, error } = await getSupabase().from('suppliers').select('*').order('id', { ascending: true });
    throwIfError(error, 'Gagal memuat daftar supplier.');
    return data || [];
  }
  const db = await getSqliteDb();
  return db.prepare('SELECT * FROM suppliers ORDER BY id ASC').all();
}

export async function getSupplierById(id) {
  if (isSupabaseEnabled()) {
    const { data, error } = await getSupabase().from('suppliers').select('*').eq('id', id).maybeSingle();
    throwIfError(error, 'Gagal memuat data supplier.');
    return data || null;
  }
  const db = await getSqliteDb();
  return db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id) || null;
}

/* ======================== PRODUCTS ======================== */

function flattenProductRow(row) {
  if (!row) return null;
  const { suppliers, ...rest } = row;
  return {
    ...rest,
    supplier_name: rest.supplier_name ?? suppliers?.name ?? '',
    reliability_score: rest.reliability_score ?? suppliers?.reliability_score ?? 0,
    supplier_city: rest.supplier_city ?? suppliers?.city ?? '',
  };
}

export async function listProductsWithSuppliers() {
  if (isSupabaseEnabled()) {
    const { data, error } = await getSupabase()
      .from('products')
      .select('*, suppliers(name, reliability_score, city)')
      .order('sku', { ascending: true });
    throwIfError(error, 'Gagal memuat daftar produk.');
    return (data || []).map(flattenProductRow);
  }
  const db = await getSqliteDb();
  return db
    .prepare(`
      SELECT p.*, s.name AS supplier_name, s.reliability_score, s.city AS supplier_city
      FROM products p
      JOIN suppliers s ON p.supplier_id = s.id
      ORDER BY p.sku ASC
    `)
    .all();
}

export async function getProductRowWithSupplier(sku) {
  if (isSupabaseEnabled()) {
    const { data, error } = await getSupabase()
      .from('products')
      .select('*, suppliers(name, reliability_score, city)')
      .eq('sku', sku)
      .maybeSingle();
    throwIfError(error, 'Gagal memuat produk.');
    return flattenProductRow(data);
  }
  const db = await getSqliteDb();
  return (
    db
      .prepare(`
        SELECT p.*, s.name AS supplier_name, s.reliability_score, s.city AS supplier_city
        FROM products p
        JOIN suppliers s ON p.supplier_id = s.id
        WHERE p.sku = ?
      `)
      .get(sku) || null
  );
}

export async function getProductRow(sku) {
  if (isSupabaseEnabled()) {
    const { data, error } = await getSupabase().from('products').select('*').eq('sku', sku).maybeSingle();
    throwIfError(error, 'Gagal memuat produk.');
    return data || null;
  }
  const db = await getSqliteDb();
  return db.prepare('SELECT * FROM products WHERE sku = ?').get(sku) || null;
}

export async function findSkusByPrefix(prefix) {
  if (isSupabaseEnabled()) {
    const { data, error } = await getSupabase().from('products').select('sku').like('sku', `${prefix}-%`);
    throwIfError(error, 'Gagal mencari SKU.');
    return data || [];
  }
  const db = await getSqliteDb();
  return db.prepare('SELECT sku FROM products WHERE sku LIKE ?').all(`${prefix}-%`);
}

export async function insertProduct(row) {
  if (isSupabaseEnabled()) {
    const { error } = await getSupabase().from('products').insert(row);
    throwIfError(error, 'Gagal menambahkan produk.');
    return;
  }
  const db = await getSqliteDb();
  db.prepare(`
    INSERT INTO products (
      sku, name, category, unit, supplier_id, unit_cost, selling_price,
      current_stock, avg_daily_demand, demand_std_dev, lead_time_days,
      service_level, ordering_cost, holding_cost_rate, last_restocked_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    row.sku,
    row.name,
    row.category,
    row.unit,
    row.supplier_id,
    row.unit_cost,
    row.selling_price,
    row.current_stock,
    row.avg_daily_demand,
    row.demand_std_dev,
    row.lead_time_days,
    row.service_level,
    row.ordering_cost,
    row.holding_cost_rate,
    row.last_restocked_at,
    row.updated_at
  );
}

export async function updateProductBySku(sku, fields) {
  if (isSupabaseEnabled()) {
    const { error } = await getSupabase().from('products').update(fields).eq('sku', sku);
    throwIfError(error, 'Gagal memperbarui produk.');
    return;
  }
  const db = await getSqliteDb();
  db.prepare(`
    UPDATE products
    SET name = ?, category = ?, unit = ?, supplier_id = ?,
        unit_cost = ?, selling_price = ?, current_stock = ?,
        avg_daily_demand = ?, demand_std_dev = ?, lead_time_days = ?,
        service_level = ?, ordering_cost = ?, holding_cost_rate = ?,
        updated_at = ?
    WHERE sku = ?
  `).run(
    fields.name,
    fields.category,
    fields.unit,
    fields.supplier_id,
    fields.unit_cost,
    fields.selling_price,
    fields.current_stock,
    fields.avg_daily_demand,
    fields.demand_std_dev,
    fields.lead_time_days,
    fields.service_level,
    fields.ordering_cost,
    fields.holding_cost_rate,
    fields.updated_at,
    sku
  );
}

export async function deleteProductBySku(sku) {
  if (isSupabaseEnabled()) {
    const { error } = await getSupabase().from('products').delete().eq('sku', sku);
    throwIfError(error, 'Gagal menghapus produk.');
    return;
  }
  const db = await getSqliteDb();
  db.prepare('DELETE FROM products WHERE sku = ?').run(sku);
}

/* ======================== PURCHASE ORDERS ======================== */

function flattenPoRow(row) {
  if (!row) return null;
  const { suppliers, ...rest } = row;
  return {
    ...rest,
    supplier_name: rest.supplier_name ?? suppliers?.name ?? '',
    lead_time_days: rest.lead_time_days ?? suppliers?.lead_time_days ?? 0,
    supplier_city: rest.supplier_city ?? suppliers?.city ?? '',
  };
}

export async function listPurchaseOrderRows() {
  if (isSupabaseEnabled()) {
    const { data, error } = await getSupabase()
      .from('purchase_orders')
      .select('*, suppliers(name, lead_time_days, city)')
      .order('created_at', { ascending: false });
    throwIfError(error, 'Gagal memuat daftar Purchase Order.');
    const rank = { PENDING: 0, APPROVED: 1, REJECTED: 2 };
    return (data || [])
      .map(flattenPoRow)
      .sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || String(b.created_at).localeCompare(String(a.created_at)));
  }
  const db = await getSqliteDb();
  return db
    .prepare(`
      SELECT po.*, s.name AS supplier_name, s.lead_time_days, s.city AS supplier_city
      FROM purchase_orders po
      JOIN suppliers s ON po.supplier_id = s.id
      ORDER BY CASE po.status WHEN 'PENDING' THEN 0 WHEN 'APPROVED' THEN 1 ELSE 2 END, po.created_at DESC
    `)
    .all();
}

export async function getPurchaseOrderItemsByPoIds(poIds) {
  const map = new Map();
  if (!poIds || poIds.length === 0) return map;

  if (isSupabaseEnabled()) {
    const { data, error } = await getSupabase()
      .from('purchase_order_items')
      .select('*')
      .in('po_id', poIds)
      .order('id', { ascending: true });
    throwIfError(error, 'Gagal memuat item Purchase Order.');
    for (const item of data || []) {
      if (!map.has(item.po_id)) map.set(item.po_id, []);
      map.get(item.po_id).push(item);
    }
    return map;
  }

  const db = await getSqliteDb();
  const stmt = db.prepare('SELECT * FROM purchase_order_items WHERE po_id = ? ORDER BY id ASC');
  for (const poId of poIds) {
    map.set(poId, stmt.all(poId));
  }
  return map;
}

export async function getPendingPoSkus() {
  if (isSupabaseEnabled()) {
    const { data, error } = await getSupabase()
      .from('purchase_order_items')
      .select('sku, purchase_orders!inner(status)')
      .eq('purchase_orders.status', 'PENDING');
    throwIfError(error, 'Gagal memeriksa SKU pada PO pending.');
    return new Set((data || []).map((r) => r.sku));
  }
  const db = await getSqliteDb();
  return new Set(
    db
      .prepare("SELECT i.sku FROM purchase_order_items i JOIN purchase_orders p ON p.id = i.po_id WHERE p.status = 'PENDING'")
      .all()
      .map((r) => r.sku)
  );
}

export async function getPoIdsReferencingSku(sku) {
  if (isSupabaseEnabled()) {
    const { data, error } = await getSupabase().from('purchase_order_items').select('po_id').eq('sku', sku);
    throwIfError(error, 'Gagal memeriksa referensi PO.');
    return [...new Set((data || []).map((r) => r.po_id))];
  }
  const db = await getSqliteDb();
  return db.prepare('SELECT DISTINCT po_id FROM purchase_order_items WHERE sku = ?').all(sku).map((r) => r.po_id);
}

export async function getNextPoSequence() {
  const rows = isSupabaseEnabled()
    ? await (async () => {
        const { data, error } = await getSupabase().from('purchase_orders').select('id');
        throwIfError(error, 'Gagal menghitung nomor PO berikutnya.');
        return data || [];
      })()
    : (await getSqliteDb()).prepare('SELECT id FROM purchase_orders').all();

  let maxSeq = 0;
  for (const r of rows) {
    const m = String(r.id).match(/-(\d+)$/);
    if (m) maxSeq = Math.max(maxSeq, Number(m[1]));
  }
  return maxSeq + 1;
}

export async function getPoSummaryStats() {
  if (isSupabaseEnabled()) {
    const { data, error } = await getSupabase().from('purchase_orders').select('status, total_amount');
    throwIfError(error, 'Gagal memuat ringkasan PO.');
    let pendingCount = 0;
    let pendingAmount = 0;
    let approvedCount = 0;
    let approvedAmount = 0;
    for (const r of data || []) {
      if (r.status === 'PENDING') {
        pendingCount += 1;
        pendingAmount += Number(r.total_amount) || 0;
      } else if (r.status === 'APPROVED') {
        approvedCount += 1;
        approvedAmount += Number(r.total_amount) || 0;
      }
    }
    return { pendingCount, pendingAmount, approvedCount, approvedAmount };
  }
  const db = await getSqliteDb();
  const pending = db.prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(total_amount),0) AS amt FROM purchase_orders WHERE status='PENDING'").get();
  const approved = db.prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(total_amount),0) AS amt FROM purchase_orders WHERE status='APPROVED'").get();
  return {
    pendingCount: pending.cnt,
    pendingAmount: pending.amt,
    approvedCount: approved.cnt,
    approvedAmount: approved.amt,
  };
}

export async function createPurchaseOrdersBatch(entries) {
  if (isSupabaseEnabled()) {
    const sb = getSupabase();
    const createdIds = [];
    try {
      for (const { po, items } of entries) {
        const { error: poErr } = await sb.from('purchase_orders').insert(po);
        throwIfError(poErr, `Gagal membuat PO ${po.id}.`);
        createdIds.push(po.id);
        const { error: itemsErr } = await sb.from('purchase_order_items').insert(items);
        throwIfError(itemsErr, `Gagal menyimpan item PO ${po.id}.`);
      }
    } catch (err) {
      if (createdIds.length > 0) {
        await sb.from('purchase_orders').delete().in('id', createdIds);
      }
      throw err;
    }
    return createdIds;
  }

  const db = await getSqliteDb();
  const createdIds = [];
  db.exec('BEGIN');
  try {
    const insertPo = db.prepare(`
      INSERT INTO purchase_orders (id, supplier_id, status, total_amount, notes, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const insertItem = db.prepare(`
      INSERT INTO purchase_order_items (po_id, sku, product_name, quantity, unit_cost, subtotal, rop_snapshot, eoq_snapshot)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const { po, items } of entries) {
      insertPo.run(po.id, po.supplier_id, po.status, po.total_amount, po.notes, po.created_by, po.created_at);
      for (const it of items) {
        insertItem.run(it.po_id, it.sku, it.product_name, it.quantity, it.unit_cost, it.subtotal, it.rop_snapshot, it.eoq_snapshot);
      }
      createdIds.push(po.id);
    }
    db.exec('COMMIT');
    return createdIds;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export async function decidePurchaseOrderAtomic(poId, normDecision, note = '') {
  if (isSupabaseEnabled()) {
    const { data, error } = await getSupabase().rpc('decide_purchase_order', {
      p_po_id: poId,
      p_decision: normDecision,
      p_note: note || '',
    });
    if (error) {
      const msg = error.message || 'Gagal memproses keputusan PO.';
      const err = new Error(msg);
      if (msg.includes('tidak ditemukan')) err.statusCode = 404;
      else if (msg.includes('sudah berstatus')) err.statusCode = 409;
      else if (msg.includes('APPROVED atau REJECTED')) err.statusCode = 400;
      throw err;
    }
    return data?.stock_changes || [];
  }

  const db = await getSqliteDb();
  const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(poId);
  if (!po) {
    const err = new Error(`Purchase Order ${poId} tidak ditemukan.`);
    err.statusCode = 404;
    throw err;
  }
  if (po.status !== 'PENDING') {
    const err = new Error(`PO ${poId} sudah berstatus ${po.status} dan tidak bisa diubah lagi.`);
    err.statusCode = 409;
    throw err;
  }

  const now = new Date().toISOString();
  const items = db.prepare('SELECT * FROM purchase_order_items WHERE po_id = ?').all(poId);

  db.exec('BEGIN');
  try {
    db.prepare(`
      UPDATE purchase_orders
      SET status = ?, decided_at = ?, decision_note = ?
      WHERE id = ?
    `).run(
      normDecision,
      now,
      note || (normDecision === 'APPROVED' ? 'Disetujui oleh pengguna' : 'Ditolak oleh pengguna'),
      poId
    );

    const stockChanges = [];
    if (normDecision === 'APPROVED') {
      const updateStock = db.prepare(`
        UPDATE products
        SET current_stock = current_stock + ?, last_restocked_at = ?, updated_at = ?
        WHERE sku = ?
      `);
      const getProd = db.prepare('SELECT current_stock FROM products WHERE sku = ?');
      for (const item of items) {
        const before = getProd.get(item.sku)?.current_stock ?? 0;
        updateStock.run(item.quantity, now, now, item.sku);
        const after = before + item.quantity;
        stockChanges.push({ sku: item.sku, product_name: item.product_name, before, added: item.quantity, after });
      }
    }

    db.exec('COMMIT');
    return stockChanges;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/* ======================== TRACES ======================== */

export async function insertTrace(trace) {
  if (isSupabaseEnabled()) {
    const { error } = await getSupabase().from('execution_traces').insert(trace);
    if (error) {
      console.error('Failed to insert trace to Supabase:', error.message);
    }
    return;
  }

  const db = await getSqliteDb();
  db.prepare(`
    INSERT INTO execution_traces (id, session_id, turn_id, step_index, event_type, tool_name, model_used, input_json, output_json, duration_ms, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    trace.id,
    trace.session_id,
    trace.turn_id,
    trace.step_index,
    trace.event_type,
    trace.tool_name,
    trace.model_used,
    trace.input_json,
    trace.output_json,
    trace.duration_ms,
    trace.status,
    trace.created_at
  );

  if (!isServerless()) {
    try {
      fs.appendFileSync(TRACE_LOG_PATH, JSON.stringify(trace) + '\n', 'utf8');
    } catch {
      // Non-fatal file logging failure
    }
  }
}

export async function queryTraces({ sessionId, limit = 80 } = {}) {
  const lim = Math.min(200, Math.max(1, Number(limit) || 80));
  if (isSupabaseEnabled()) {
    let q = getSupabase()
      .from('execution_traces')
      .select('*')
      .order('created_at', { ascending: false })
      .order('step_index', { ascending: false })
      .limit(lim);
    if (sessionId) q = q.eq('session_id', sessionId);
    const { data, error } = await q;
    throwIfError(error, 'Gagal memuat execution traces.');
    return data || [];
  }
  const db = await getSqliteDb();
  return sessionId
    ? db.prepare('SELECT * FROM execution_traces WHERE session_id = ? ORDER BY created_at DESC, step_index DESC LIMIT ?').all(sessionId, lim)
    : db.prepare('SELECT * FROM execution_traces ORDER BY created_at DESC, step_index DESC LIMIT ?').all(lim);
}

export async function countTraces() {
  if (isSupabaseEnabled()) {
    const { count, error } = await getSupabase().from('execution_traces').select('*', { count: 'exact', head: true });
    throwIfError(error, 'Gagal menghitung trace.');
    return count || 0;
  }
  const db = await getSqliteDb();
  return db.prepare('SELECT COUNT(*) AS cnt FROM execution_traces').get().cnt;
}

/* ======================== CHAT SESSIONS & MESSAGES ======================== */

export async function getSessionById(id) {
  if (isSupabaseEnabled()) {
    const { data, error } = await getSupabase().from('chat_sessions').select('*').eq('id', id).maybeSingle();
    throwIfError(error, 'Gagal memuat sesi chat.');
    return data || null;
  }
  const db = await getSqliteDb();
  return db.prepare('SELECT * FROM chat_sessions WHERE id = ?').get(id) || null;
}

export async function insertSession(session) {
  if (isSupabaseEnabled()) {
    const { error } = await getSupabase().from('chat_sessions').insert(session);
    throwIfError(error, 'Gagal membuat sesi chat.');
    return;
  }
  const db = await getSqliteDb();
  db.prepare(`
    INSERT INTO chat_sessions (id, title, context_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(session.id, session.title, session.context_json, session.created_at, session.updated_at);
}

export async function updateSessionById(id, fields) {
  if (isSupabaseEnabled()) {
    const { error } = await getSupabase().from('chat_sessions').update(fields).eq('id', id);
    throwIfError(error, 'Gagal memperbarui sesi chat.');
    return;
  }
  const db = await getSqliteDb();
  const keys = Object.keys(fields);
  const sets = keys.map((k) => `${k} = ?`).join(', ');
  const vals = keys.map((k) => fields[k]);
  db.prepare(`UPDATE chat_sessions SET ${sets} WHERE id = ?`).run(...vals, id);
}

export async function listSessionRows(limit = 30) {
  if (isSupabaseEnabled()) {
    const sb = getSupabase();
    const { data: sessions, error } = await sb
      .from('chat_sessions')
      .select('*, chat_messages(count)')
      .order('updated_at', { ascending: false })
      .limit(limit);
    throwIfError(error, 'Gagal memuat daftar sesi chat.');
    return (sessions || []).map(({ chat_messages, ...rest }) => ({
      ...rest,
      message_count: chat_messages?.[0]?.count ?? 0,
    }));
  }
  const db = await getSqliteDb();
  return db
    .prepare(`
      SELECT s.*,
        (SELECT COUNT(*) FROM chat_messages m WHERE m.session_id = s.id) AS message_count
      FROM chat_sessions s
      ORDER BY s.updated_at DESC
      LIMIT ?
    `)
    .all(limit);
}

export async function listMessagesBySession(sessionId) {
  if (isSupabaseEnabled()) {
    const { data, error } = await getSupabase()
      .from('chat_messages')
      .select('*')
      .eq('session_id', sessionId)
      .order('created_at', { ascending: true });
    throwIfError(error, 'Gagal memuat pesan sesi.');
    return data || [];
  }
  const db = await getSqliteDb();
  return db.prepare('SELECT * FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC, rowid ASC').all(sessionId);
}

export async function insertMessage(msg) {
  if (isSupabaseEnabled()) {
    const { error } = await getSupabase().from('chat_messages').insert(msg);
    throwIfError(error, 'Gagal menyimpan pesan chat.');
    return;
  }
  const db = await getSqliteDb();
  db.prepare(`
    INSERT INTO chat_messages (id, session_id, role, content, metadata_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(msg.id, msg.session_id, msg.role, msg.content, msg.metadata_json, msg.created_at);
}
