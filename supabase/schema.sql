-- ============================================================================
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
  ('SUP-01', 'PT Nusantara Pangan Jaya', 'Sembako', 3, 0.96, '021-5510-1001', 'order@nusantarapangan.id', 'Jakarta'),
  ('SUP-02', 'CV Sumber Rezeki Grosir', 'Sembako', 5, 0.91, '022-7302-2040', 'sales@sumberrezeki.id', 'Bandung'),
  ('SUP-03', 'PT Tirta Segar Mandiri', 'Minuman', 2, 0.97, '021-8891-3312', 'supply@tirtasegar.id', 'Bekasi'),
  ('SUP-04', 'PT Boga Kreasi Sentosa', 'Makanan', 4, 0.93, '031-5920-4418', 'po@bogakreasi.id', 'Surabaya'),
  ('SUP-05', 'PT Bersih Utama Distribusi', 'Kebersihan', 3, 0.95, '021-6642-5590', 'orders@bersihutama.id', 'Tangerang'),
  ('SUP-06', 'CV Griya Perlengkapan Prima', 'Perlengkapan Rumah', 6, 0.89, '024-7611-6620', 'grosir@griyaprima.id', 'Semarang')
ON CONFLICT (id) DO NOTHING;

-- Seed 100 SKU Produk
INSERT INTO public.products (
  sku, name, category, unit, supplier_id, unit_cost, selling_price,
  current_stock, avg_daily_demand, demand_std_dev, lead_time_days,
  service_level, ordering_cost, holding_cost_rate, last_restocked_at, updated_at
)
VALUES
  ('SMB-001', 'Beras Ramos Premium 5kg', 'Sembako', 'sak', 'SUP-02', 72000, 87800, 12, 14, 3.1, 5, 0.98, 75000, 0.2, '2026-12-25T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('SMB-002', 'Beras Pandan Wangi 5kg', 'Sembako', 'sak', 'SUP-01', 78000, 95200, 38, 9, 2.4, 3, 0.95, 75000, 0.2, '2026-12-21T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('SMB-003', 'Gula Pasir Kristal 1kg', 'Sembako', 'pack', 'SUP-01', 16500, 20100, 26, 32, 10.2, 3, 0.95, 75000, 0.2, '2026-12-17T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('SMB-004', 'Minyak Goreng Pouch 2L', 'Sembako', 'pouch', 'SUP-02', 34000, 41500, 18, 26, 9.6, 5, 0.98, 75000, 0.2, '2026-12-13T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('SMB-005', 'Minyak Goreng Botol 1L', 'Sembako', 'botol', 'SUP-01', 18500, 22600, 95, 18, 4, 3, 0.95, 75000, 0.2, '2026-12-09T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('SMB-006', 'Tepung Terigu Segitiga 1kg', 'Sembako', 'pack', 'SUP-01', 13500, 16500, 62, 20, 5.4, 3, 0.95, 75000, 0.2, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('SMB-007', 'Telur Ayam Negeri 1kg', 'Sembako', 'kg', 'SUP-02', 28000, 34200, 14, 28, 9, 5, 0.98, 75000, 0.2, '2026-12-22T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('SMB-008', 'Garam Beryodium 250g', 'Sembako', 'pack', 'SUP-01', 4500, 5500, 140, 15, 5.6, 3, 0.9, 75000, 0.2, '2026-12-18T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('SMB-009', 'Kecap Manis Refill 550ml', 'Sembako', 'pouch', 'SUP-01', 21000, 25600, 28, 14, 3.1, 3, 0.95, 75000, 0.2, '2026-12-14T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('SMB-010', 'Saus Sambal Botol 340ml', 'Sembako', 'botol', 'SUP-02', 15000, 18300, 70, 12, 3.2, 5, 0.9, 75000, 0.2, '2026-12-10T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('SMB-011', 'Saus Tomat Refill 500g', 'Sembako', 'pouch', 'SUP-01', 13000, 15900, 48, 8, 2.6, 3, 0.9, 75000, 0.2, '2026-12-06T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('SMB-012', 'Kacang Hijau 500g', 'Sembako', 'pack', 'SUP-01', 14000, 17100, 36, 6, 2.2, 3, 0.9, 75000, 0.2, '2026-12-23T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('SMB-013', 'Kacang Tanah Kupas 500g', 'Sembako', 'pack', 'SUP-02', 17500, 21400, 11, 7, 1.5, 5, 0.9, 75000, 0.2, '2026-12-19T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('SMB-014', 'Bumbu Kaldu Ayam 250g', 'Sembako', 'pack', 'SUP-01', 11000, 13400, 84, 16, 4.3, 3, 0.95, 75000, 0.2, '2026-12-15T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('SMB-015', 'Santan Instan 65ml', 'Sembako', 'pack', 'SUP-01', 3800, 4600, 19, 25, 8, 3, 0.95, 75000, 0.2, '2026-12-11T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('SMB-016', 'Margarin Sachet 200g', 'Sembako', 'pack', 'SUP-02', 7200, 8800, 52, 14, 5.2, 5, 0.9, 75000, 0.2, '2026-12-07T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('SMB-017', 'Tepung Tapioka 500g', 'Sembako', 'pack', 'SUP-01', 8500, 10400, 44, 10, 2.2, 3, 0.9, 75000, 0.2, '2026-12-24T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('SMB-018', 'Bihun Jagung 320g', 'Sembako', 'pack', 'SUP-01', 9500, 11600, 33, 11, 3, 3, 0.9, 75000, 0.2, '2026-12-20T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('SMB-019', 'Gula Merah Aren 500g', 'Sembako', 'pack', 'SUP-02', 15500, 18900, 8, 6, 1.9, 5, 0.9, 75000, 0.2, '2026-12-16T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('SMB-020', 'Sarden Kaleng 425g', 'Sembako', 'kaleng', 'SUP-01', 24500, 29900, 58, 10, 3.7, 3, 0.95, 75000, 0.2, '2026-12-12T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MNM-021', 'Air Mineral Botol 600ml', 'Minuman', 'dus', 'SUP-03', 42000, 51200, 12, 24, 5.3, 2, 0.98, 50000, 0.2, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MNM-022', 'Air Mineral Galon 19L', 'Minuman', 'galon', 'SUP-03', 19500, 23800, 24, 20, 5.4, 2, 0.98, 50000, 0.2, '2026-12-22T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MNM-023', 'Teh Celup Melati 25s', 'Minuman', 'kotak', 'SUP-03', 8500, 10400, 65, 14, 4.5, 2, 0.95, 50000, 0.2, '2026-12-18T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MNM-024', 'Teh Botol Kotak 250ml', 'Minuman', 'dus', 'SUP-03', 68000, 83000, 15, 12, 4.4, 2, 0.95, 50000, 0.2, '2026-12-14T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MNM-025', 'Kopi Sachet Hitam 10s', 'Minuman', 'renceng', 'SUP-03', 12000, 14600, 16, 22, 4.8, 2, 0.95, 50000, 0.2, '2026-12-10T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MNM-026', 'Kopi Susu Gula Aren RTD', 'Minuman', 'botol', 'SUP-03', 9500, 11600, 74, 16, 4.3, 2, 0.95, 50000, 0.2, '2026-12-06T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MNM-027', 'Susu UHT Full Cream 1L', 'Minuman', 'kotak', 'SUP-03', 19000, 23200, 11, 18, 5.8, 2, 0.98, 50000, 0.2, '2026-12-23T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MNM-028', 'Susu UHT Cokelat 250ml', 'Minuman', 'kotak', 'SUP-03', 6500, 7900, 88, 20, 7.4, 2, 0.95, 50000, 0.2, '2026-12-19T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MNM-029', 'Susu Kental Manis 370g', 'Minuman', 'kaleng', 'SUP-03', 12500, 15300, 46, 14, 3.1, 2, 0.95, 50000, 0.2, '2026-12-15T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MNM-030', 'Sirup Cocopandan 460ml', 'Minuman', 'botol', 'SUP-03', 23500, 28700, 92, 7, 1.9, 2, 0.9, 50000, 0.2, '2026-12-11T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MNM-031', 'Minuman Isotonik 500ml', 'Minuman', 'botol', 'SUP-03', 7500, 9200, 22, 16, 5.1, 2, 0.95, 50000, 0.2, '2026-12-07T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MNM-032', 'Jus Jeruk Kotak 1L', 'Minuman', 'kotak', 'SUP-03', 17000, 20700, 31, 8, 3, 2, 0.9, 50000, 0.2, '2026-12-24T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MNM-033', 'Minuman Soda Kaleng 330ml', 'Minuman', 'kaleng', 'SUP-03', 6800, 8300, 115, 12, 2.6, 2, 0.9, 50000, 0.2, '2026-12-20T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MNM-034', 'Cokelat Bubuk Sachet 10s', 'Minuman', 'renceng', 'SUP-03', 18000, 22000, 27, 8, 2.2, 2, 0.9, 50000, 0.2, '2026-12-16T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MNM-035', 'Teh Tarik Instan 5s', 'Minuman', 'pack', 'SUP-03', 14500, 17700, 41, 9, 2.9, 2, 0.9, 50000, 0.2, '2026-12-12T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MNM-036', 'Minuman Jahe Hangat 10s', 'Minuman', 'pack', 'SUP-03', 13500, 16500, 9, 7, 2.6, 2, 0.9, 50000, 0.2, '2026-12-08T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MNM-037', 'Kopi Tubruk 165g', 'Minuman', 'pack', 'SUP-03', 16000, 19500, 54, 11, 2.4, 2, 0.95, 50000, 0.2, '2026-12-25T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MNM-038', 'Air Soda Botol 390ml', 'Minuman', 'botol', 'SUP-03', 5800, 7100, 132, 8, 2.2, 2, 0.9, 50000, 0.2, '2026-12-21T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MNM-039', 'Matcha Latte RTD 250ml', 'Minuman', 'botol', 'SUP-03', 11000, 13400, 18, 10, 3.2, 2, 0.9, 50000, 0.2, '2026-12-17T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MNM-040', 'Minuman Yogurt 200ml', 'Minuman', 'botol', 'SUP-03', 8200, 10000, 39, 12, 4.4, 2, 0.95, 50000, 0.2, '2026-12-13T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MKN-041', 'Mi Instan Goreng 85g', 'Makanan', 'dus', 'SUP-04', 112000, 136600, 9, 20, 4.4, 4, 0.98, 50000, 0.2, '2026-12-06T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MKN-042', 'Mi Instan Kuah Soto 75g', 'Makanan', 'dus', 'SUP-04', 108000, 131800, 29, 16, 4.3, 4, 0.95, 50000, 0.2, '2026-12-23T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MKN-043', 'Mi Instan Pedas Korea', 'Makanan', 'pack', 'SUP-04', 18500, 22600, 14, 12, 3.8, 4, 0.95, 50000, 0.2, '2026-12-19T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MKN-044', 'Biskuit Kelapa 300g', 'Makanan', 'pack', 'SUP-04', 11500, 14000, 52, 10, 3.7, 4, 0.9, 50000, 0.2, '2026-12-15T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MKN-045', 'Wafer Cokelat 145g', 'Makanan', 'pack', 'SUP-04', 9800, 12000, 68, 14, 3.1, 4, 0.95, 50000, 0.2, '2026-12-11T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MKN-046', 'Keripik Kentang Original 68g', 'Makanan', 'pack', 'SUP-04', 12000, 14600, 17, 12, 3.2, 4, 0.95, 50000, 0.2, '2026-12-07T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MKN-047', 'Keripik Singkong Balado 150g', 'Makanan', 'pack', 'SUP-04', 10500, 12800, 44, 9, 2.9, 4, 0.9, 50000, 0.2, '2026-12-24T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MKN-048', 'Roti Tawar Gandum', 'Makanan', 'pack', 'SUP-04', 17500, 21400, 8, 15, 5.6, 4, 0.98, 50000, 0.2, '2026-12-20T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MKN-049', 'Roti Sobek Cokelat', 'Makanan', 'pack', 'SUP-04', 16000, 19500, 25, 10, 2.2, 4, 0.95, 50000, 0.2, '2026-12-16T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MKN-050', 'Selai Kacang 250g', 'Makanan', 'jar', 'SUP-04', 24000, 29300, 49, 6, 1.6, 4, 0.9, 50000, 0.2, '2026-12-12T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MKN-051', 'Selai Cokelat Hazelnut 200g', 'Makanan', 'jar', 'SUP-04', 29000, 35400, 13, 5, 1.6, 4, 0.9, 50000, 0.2, '2026-12-08T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MKN-052', 'Sereal Jagung 275g', 'Makanan', 'kotak', 'SUP-04', 26500, 32300, 34, 7, 2.6, 4, 0.9, 50000, 0.2, '2026-12-25T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MKN-053', 'Oatmeal Instan 400g', 'Makanan', 'pack', 'SUP-04', 22000, 26800, 61, 8, 1.8, 4, 0.9, 50000, 0.2, '2026-12-21T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MKN-054', 'Kacang Atom Bawang 120g', 'Makanan', 'pack', 'SUP-04', 9200, 11200, 77, 11, 3, 4, 0.9, 50000, 0.2, '2026-12-17T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MKN-055', 'Crackers Asin 240g', 'Makanan', 'pack', 'SUP-04', 11000, 13400, 38, 9, 2.9, 4, 0.9, 50000, 0.2, '2026-12-13T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MKN-056', 'Permen Mint 125g', 'Makanan', 'pack', 'SUP-04', 7800, 9500, 145, 10, 3.7, 4, 0.9, 50000, 0.2, '2026-12-09T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MKN-057', 'Cokelat Batang 65g', 'Makanan', 'batang', 'SUP-04', 14500, 17700, 21, 13, 2.9, 4, 0.95, 50000, 0.2, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MKN-058', 'Makaroni Instan 60g', 'Makanan', 'pack', 'SUP-04', 7500, 9200, 53, 11, 3, 4, 0.9, 50000, 0.2, '2026-12-22T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MKN-059', 'Abone Sapi 100g', 'Makanan', 'pack', 'SUP-04', 28500, 34800, 7, 4, 1.3, 4, 0.9, 50000, 0.2, '2026-12-18T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('MKN-060', 'Nugget Ayam 500g', 'Makanan', 'pack', 'SUP-04', 44000, 53700, 26, 9, 3.3, 4, 0.95, 50000, 0.2, '2026-12-14T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('KBR-061', 'Sabun Mandi Cair Refill 450ml', 'Kebersihan', 'pouch', 'SUP-05', 24500, 29900, 15, 11, 2.4, 3, 0.95, 50000, 0.2, '2026-12-07T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('KBR-062', 'Sabun Mandi Batang 80g', 'Kebersihan', 'batang', 'SUP-05', 4800, 5900, 92, 18, 4.9, 3, 0.95, 50000, 0.2, '2026-12-24T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('KBR-063', 'Shampoo Anti Ketombe 170ml', 'Kebersihan', 'botol', 'SUP-05', 22000, 26800, 19, 9, 2.9, 3, 0.95, 50000, 0.2, '2026-12-20T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('KBR-064', 'Pasta Gigi Herbal 190g', 'Kebersihan', 'tube', 'SUP-05', 16500, 20100, 58, 12, 4.4, 3, 0.95, 50000, 0.2, '2026-12-16T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('KBR-065', 'Sikat Gigi Medium 3s', 'Kebersihan', 'pack', 'SUP-05', 15000, 18300, 47, 8, 1.8, 3, 0.9, 50000, 0.2, '2026-12-12T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('KBR-066', 'Deterjen Bubuk 800g', 'Kebersihan', 'pack', 'SUP-05', 21000, 25600, 11, 15, 4.1, 3, 0.95, 50000, 0.2, '2026-12-08T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('KBR-067', 'Deterjen Cair Refill 750ml', 'Kebersihan', 'pouch', 'SUP-05', 23500, 28700, 33, 14, 4.5, 3, 0.95, 50000, 0.2, '2026-12-25T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('KBR-068', 'Pewangi Pakaian 800ml', 'Kebersihan', 'pouch', 'SUP-05', 14000, 17100, 64, 12, 4.4, 3, 0.9, 50000, 0.2, '2026-12-21T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('KBR-069', 'Sabun Cuci Piring Jeruk 780ml', 'Kebersihan', 'pouch', 'SUP-05', 16500, 20100, 14, 16, 3.5, 3, 0.95, 50000, 0.2, '2026-12-17T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('KBR-070', 'Pembersih Lantai Pine 780ml', 'Kebersihan', 'pouch', 'SUP-05', 15500, 18900, 42, 11, 3, 3, 0.9, 50000, 0.2, '2026-12-13T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('KBR-071', 'Pembersih Kaca Botol 440ml', 'Kebersihan', 'botol', 'SUP-05', 13000, 15900, 76, 6, 1.9, 3, 0.9, 50000, 0.2, '2026-12-09T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('KBR-072', 'Cairan Disinfektan 500ml', 'Kebersihan', 'botol', 'SUP-05', 24000, 29300, 12, 8, 3, 3, 0.95, 50000, 0.2, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('KBR-073', 'Hand Sanitizer Gel 100ml', 'Kebersihan', 'botol', 'SUP-05', 11500, 14000, 110, 9, 2, 3, 0.9, 50000, 0.2, '2026-12-22T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('KBR-074', 'Tisu Wajah 250 Sheet', 'Kebersihan', 'pack', 'SUP-05', 12500, 15300, 18, 19, 5.1, 3, 0.95, 50000, 0.2, '2026-12-18T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('KBR-075', 'Tisu Basah Antiseptik 50s', 'Kebersihan', 'pack', 'SUP-05', 14000, 17100, 39, 10, 3.2, 3, 0.9, 50000, 0.2, '2026-12-14T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('KBR-076', 'Tisu Dapur Roll 2s', 'Kebersihan', 'pack', 'SUP-05', 16500, 20100, 29, 8, 3, 3, 0.9, 50000, 0.2, '2026-12-10T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('KBR-077', 'Pemutih Pakaian 500ml', 'Kebersihan', 'botol', 'SUP-05', 9500, 11600, 54, 6, 1.3, 3, 0.9, 50000, 0.2, '2026-12-06T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('KBR-078', 'Karbol Wangi 750ml', 'Kebersihan', 'pouch', 'SUP-05', 14500, 17700, 21, 7, 1.9, 3, 0.9, 50000, 0.2, '2026-12-23T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('KBR-079', 'Kamper Lemari 5s', 'Kebersihan', 'pack', 'SUP-05', 13500, 16500, 68, 5, 1.6, 3, 0.9, 50000, 0.2, '2026-12-19T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('KBR-080', 'Pengharum Ruangan Gel', 'Kebersihan', 'pcs', 'SUP-05', 15000, 18300, 10, 7, 2.6, 3, 0.9, 50000, 0.2, '2026-12-15T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('PRM-081', 'Baterai AA Alkaline 4s', 'Perlengkapan Rumah', 'pack', 'SUP-06', 22000, 26800, 14, 9, 2, 6, 0.95, 50000, 0.2, '2026-12-08T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('PRM-082', 'Baterai AAA Alkaline 4s', 'Perlengkapan Rumah', 'pack', 'SUP-06', 21000, 25600, 44, 7, 1.9, 6, 0.9, 50000, 0.2, '2026-12-25T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('PRM-083', 'Lampu LED 9W Putih', 'Perlengkapan Rumah', 'pcs', 'SUP-06', 28000, 34200, 12, 8, 2.6, 6, 0.95, 50000, 0.2, '2026-12-21T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('PRM-084', 'Lampu LED 12W Putih', 'Perlengkapan Rumah', 'pcs', 'SUP-06', 34000, 41500, 36, 6, 2.2, 6, 0.9, 50000, 0.2, '2026-12-17T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('PRM-085', 'Kantong Sampah Hitam 50x75', 'Perlengkapan Rumah', 'roll', 'SUP-06', 13500, 16500, 22, 11, 2.4, 6, 0.95, 50000, 0.2, '2026-12-13T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('PRM-086', 'Plastik Wrap Makanan 30m', 'Perlengkapan Rumah', 'roll', 'SUP-06', 19500, 23800, 51, 5, 1.4, 6, 0.9, 50000, 0.2, '2026-12-09T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('PRM-087', 'Aluminium Foil 7m', 'Perlengkapan Rumah', 'roll', 'SUP-06', 21500, 26200, 62, 4, 1.3, 6, 0.9, 50000, 0.2, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('PRM-088', 'Spons Cuci Piring 3s', 'Perlengkapan Rumah', 'pack', 'SUP-06', 9500, 11600, 74, 12, 4.4, 6, 0.9, 50000, 0.2, '2026-12-22T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('PRM-089', 'Sapu Ijuk Gagang Kayu', 'Perlengkapan Rumah', 'pcs', 'SUP-06', 26000, 31700, 16, 4, 1, 6, 0.9, 50000, 0.2, '2026-12-18T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('PRM-090', 'Pel Lantai Microfiber', 'Perlengkapan Rumah', 'pcs', 'SUP-06', 48000, 58600, 29, 3, 1, 6, 0.9, 50000, 0.2, '2026-12-14T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('PRM-091', 'Ember Plastik 18L', 'Perlengkapan Rumah', 'pcs', 'SUP-06', 32000, 39000, 41, 3, 1, 6, 0.9, 50000, 0.2, '2026-12-10T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('PRM-092', 'Gantungan Baju 10s', 'Perlengkapan Rumah', 'pack', 'SUP-06', 18000, 22000, 57, 6, 2.2, 6, 0.9, 50000, 0.2, '2026-12-06T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('PRM-093', 'Jepitan Jemuran 20s', 'Perlengkapan Rumah', 'pack', 'SUP-06', 14000, 17100, 83, 5, 1.1, 6, 0.9, 50000, 0.2, '2026-12-23T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('PRM-094', 'Korek Api Gas 5s', 'Perlengkapan Rumah', 'pack', 'SUP-06', 11000, 13400, 18, 10, 2.7, 6, 0.95, 50000, 0.2, '2026-12-19T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('PRM-095', 'Lilin Putih Darurat 8s', 'Perlengkapan Rumah', 'pack', 'SUP-06', 12500, 15300, 49, 6, 1.9, 6, 0.9, 50000, 0.2, '2026-12-15T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('PRM-096', 'Lem Super Serbaguna 3g', 'Perlengkapan Rumah', 'tube', 'SUP-06', 8500, 10400, 112, 8, 3, 6, 0.9, 50000, 0.2, '2026-12-11T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('PRM-097', 'Lakban Bening 48mm', 'Perlengkapan Rumah', 'roll', 'SUP-06', 12000, 14600, 34, 7, 1.5, 6, 0.9, 50000, 0.2, '2026-12-07T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('PRM-098', 'Gunting Serbaguna Stainless', 'Perlengkapan Rumah', 'pcs', 'SUP-06', 19000, 23200, 9, 4, 1.1, 6, 0.9, 50000, 0.2, '2026-12-24T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('PRM-099', 'Botol Minum BPA Free 750ml', 'Perlengkapan Rumah', 'pcs', 'SUP-06', 36000, 43900, 27, 5, 1.6, 6, 0.9, 50000, 0.2, '2026-12-20T00:00:00.000Z', '2026-12-26T00:00:00.000Z'),
  ('PRM-100', 'Stop Kontak 4 Lubang 3m', 'Perlengkapan Rumah', 'pcs', 'SUP-06', 54000, 65900, 11, 4, 1.5, 6, 0.95, 50000, 0.2, '2026-12-16T00:00:00.000Z', '2026-12-26T00:00:00.000Z')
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
  '2026-12-20T00:00:00.000Z',
  '2026-12-21T00:00:00.000Z',
  'Disetujui manajer gudang'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.purchase_order_items (po_id, sku, product_name, quantity, unit_cost, subtotal, rop_snapshot, eoq_snapshot)
SELECT 'PO-2026-0001', 'MNM-021', 'Air Mineral Botol 600ml', 60, 42000, 2520000, 62, 131
WHERE NOT EXISTS (
  SELECT 1 FROM public.purchase_order_items WHERE po_id = 'PO-2026-0001' AND sku = 'MNM-021'
);
