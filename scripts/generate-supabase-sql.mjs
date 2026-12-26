import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPPLIERS, buildSeedProducts } from '../backend/src/seedData.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const outPath = path.resolve(__dirname, '..', 'supabase', 'schema.sql');

const sqlStr = (v) => (v === null || v === undefined ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);
const sqlNum = (v) => (v === null || v === undefined ? 'NULL' : String(Number(v)));

const nowIso = '2026-12-26T00:00:00.000Z';
const poCreatedIso = '2026-12-20T00:00:00.000Z';
const poDecidedIso = '2026-12-21T00:00:00.000Z';
const products = buildSeedProducts(nowIso);

const supplierValues = SUPPLIERS.map(
  (s) =>
    `  (${sqlStr(s.id)}, ${sqlStr(s.name)}, ${sqlStr(s.category_focus)}, ${sqlNum(s.lead_time_days)}, ${sqlNum(s.reliability_score)}, ${sqlStr(s.phone)}, ${sqlStr(s.email)}, ${sqlStr(s.city)})`
).join(',\n');

const productValues = products.map(
  (p) =>
    `  (${sqlStr(p.sku)}, ${sqlStr(p.name)}, ${sqlStr(p.category)}, ${sqlStr(p.unit)}, ${sqlStr(p.supplier_id)}, ${sqlNum(p.unit_cost)}, ${sqlNum(p.selling_price)}, ${sqlNum(p.current_stock)}, ${sqlNum(p.avg_daily_demand)}, ${sqlNum(p.demand_std_dev)}, ${sqlNum(p.lead_time_days)}, ${sqlNum(p.service_level)}, ${sqlNum(p.ordering_cost)}, ${sqlNum(p.holding_cost_rate)}, ${sqlStr(p.last_restocked_at)}, ${sqlStr(p.updated_at)})`
).join(',\n');

const sql = `-- ============================================================================
-- Smart Inventory Management Agent — Supabase (PostgreSQL) Schema & Seed Data
-- ============================================================================
-- Cara pakai:
--   1. Buka Supabase Dashboard -> SQL Editor -> New Query
--   2. Tempel seluruh isi file ini, lalu klik "Run"
--   3. Aman dijalankan ulang (semua perintah idempotent / ON CONFLICT DO NOTHING)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.suppliers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category_focus TEXT NOT NULL,
  lead_time_days INTEGER NOT NULL,
  reliability_score DOUBLE PRECISION NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  city TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.products (
  sku TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  unit TEXT NOT NULL,
  supplier_id TEXT NOT NULL REFERENCES public.suppliers(id),
  unit_cost DOUBLE PRECISION NOT NULL,
  selling_price DOUBLE PRECISION NOT NULL,
  current_stock INTEGER NOT NULL,
  avg_daily_demand DOUBLE PRECISION NOT NULL,
  demand_std_dev DOUBLE PRECISION NOT NULL,
  lead_time_days INTEGER NOT NULL,
  service_level DOUBLE PRECISION NOT NULL DEFAULT 0.95,
  ordering_cost DOUBLE PRECISION NOT NULL DEFAULT 50000,
  holding_cost_rate DOUBLE PRECISION NOT NULL DEFAULT 0.20,
  last_restocked_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.purchase_orders (
  id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES public.suppliers(id),
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  total_amount DOUBLE PRECISION NOT NULL,
  notes TEXT,
  created_by TEXT NOT NULL DEFAULT 'AI Agent',
  created_at TEXT NOT NULL,
  decided_at TEXT,
  decision_note TEXT
);

CREATE TABLE IF NOT EXISTS public.purchase_order_items (
  id BIGSERIAL PRIMARY KEY,
  po_id TEXT NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  sku TEXT NOT NULL REFERENCES public.products(sku),
  product_name TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  unit_cost DOUBLE PRECISION NOT NULL,
  subtotal DOUBLE PRECISION NOT NULL,
  rop_snapshot INTEGER NOT NULL,
  eoq_snapshot INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS public.execution_traces (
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

CREATE TABLE IF NOT EXISTS public.chat_sessions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  context_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.chat_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES public.chat_sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

-- Indexes untuk performa query
CREATE INDEX IF NOT EXISTS idx_products_category ON public.products(category);
CREATE INDEX IF NOT EXISTS idx_products_supplier ON public.products(supplier_id);
CREATE INDEX IF NOT EXISTS idx_po_status ON public.purchase_orders(status);
CREATE INDEX IF NOT EXISTS idx_po_items_po_id ON public.purchase_order_items(po_id);
CREATE INDEX IF NOT EXISTS idx_po_items_sku ON public.purchase_order_items(sku);
CREATE INDEX IF NOT EXISTS idx_traces_session ON public.execution_traces(session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_session ON public.chat_messages(session_id, created_at ASC);

-- Aktifkan Row Level Security (backend Vercel memakai SUPABASE_SERVICE_ROLE_KEY)
ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.execution_traces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;

-- Fungsi atomik (transaksional) untuk Approve / Reject Purchase Order
CREATE OR REPLACE FUNCTION public.decide_purchase_order(
  p_po_id TEXT,
  p_decision TEXT,
  p_note TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_decision TEXT := UPPER(COALESCE(p_decision, ''));
  v_po RECORD;
  v_item RECORD;
  v_before INTEGER;
  v_after INTEGER;
  v_now TEXT := to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_note TEXT;
  v_changes JSONB := '[]'::JSONB;
BEGIN
  IF v_decision NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'Keputusan harus APPROVED atau REJECTED.';
  END IF;

  SELECT * INTO v_po
  FROM public.purchase_orders
  WHERE id = p_po_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase Order % tidak ditemukan.', p_po_id;
  END IF;

  IF v_po.status <> 'PENDING' THEN
    RAISE EXCEPTION 'PO % sudah berstatus % dan tidak bisa diubah lagi.', p_po_id, v_po.status;
  END IF;

  v_note := CASE
    WHEN COALESCE(NULLIF(TRIM(p_note), ''), '') <> '' THEN p_note
    WHEN v_decision = 'APPROVED' THEN 'Disetujui oleh pengguna'
    ELSE 'Ditolak oleh pengguna'
  END;

  UPDATE public.purchase_orders
  SET status = v_decision, decided_at = v_now, decision_note = v_note
  WHERE id = p_po_id;

  IF v_decision = 'APPROVED' THEN
    FOR v_item IN
      SELECT sku, product_name, quantity
      FROM public.purchase_order_items
      WHERE po_id = p_po_id
      ORDER BY id ASC
    LOOP
      SELECT current_stock INTO v_before
      FROM public.products
      WHERE sku = v_item.sku
      FOR UPDATE;

      v_before := COALESCE(v_before, 0);
      v_after := v_before + v_item.quantity;

      UPDATE public.products
      SET current_stock = v_after, last_restocked_at = v_now, updated_at = v_now
      WHERE sku = v_item.sku;

      v_changes := v_changes || jsonb_build_array(
        jsonb_build_object(
          'sku', v_item.sku,
          'product_name', v_item.product_name,
          'before', v_before,
          'added', v_item.quantity,
          'after', v_after
        )
      );
    END LOOP;
  END IF;

  RETURN jsonb_build_object('stock_changes', v_changes);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.decide_purchase_order(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decide_purchase_order(TEXT, TEXT, TEXT) TO service_role;

-- Seed 6 Supplier
INSERT INTO public.suppliers (id, name, category_focus, lead_time_days, reliability_score, phone, email, city)
VALUES
${supplierValues}
ON CONFLICT (id) DO NOTHING;

-- Seed 100 SKU Produk
INSERT INTO public.products (
  sku, name, category, unit, supplier_id, unit_cost, selling_price,
  current_stock, avg_daily_demand, demand_std_dev, lead_time_days,
  service_level, ordering_cost, holding_cost_rate, last_restocked_at, updated_at
)
VALUES
${productValues}
ON CONFLICT (sku) DO NOTHING;

-- Seed 1 Purchase Order Historis (APPROVED)
INSERT INTO public.purchase_orders (id, supplier_id, status, total_amount, notes, created_by, created_at, decided_at, decision_note)
VALUES (
  'PO-2026-0001',
  'SUP-03',
  'APPROVED',
  2520000,
  'Restok rutin minuman fast-moving minggu lalu',
  'AI Agent',
  ${sqlStr(poCreatedIso)},
  ${sqlStr(poDecidedIso)},
  'Disetujui manajer gudang'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.purchase_order_items (po_id, sku, product_name, quantity, unit_cost, subtotal, rop_snapshot, eoq_snapshot)
SELECT 'PO-2026-0001', 'MNM-021', 'Air Mineral Botol 600ml', 60, 42000, 2520000, 62, 131
WHERE NOT EXISTS (
  SELECT 1 FROM public.purchase_order_items WHERE po_id = 'PO-2026-0001' AND sku = 'MNM-021'
);
`;

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, sql, 'utf8');
console.log(`Generated ${outPath} with ${SUPPLIERS.length} suppliers and ${products.length} products.`);
