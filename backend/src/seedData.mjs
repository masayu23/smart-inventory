export const SUPPLIERS = [
  { id: 'SUP-01', name: 'PT Nusantara Pangan Jaya', category_focus: 'Sembako', lead_time_days: 3, reliability_score: 0.96, phone: '021-5510-1001', email: 'order@nusantarapangan.id', city: 'Jakarta' },
  { id: 'SUP-02', name: 'CV Sumber Rezeki Grosir', category_focus: 'Sembako', lead_time_days: 5, reliability_score: 0.91, phone: '022-7302-2040', email: 'sales@sumberrezeki.id', city: 'Bandung' },
  { id: 'SUP-03', name: 'PT Tirta Segar Mandiri', category_focus: 'Minuman', lead_time_days: 2, reliability_score: 0.97, phone: '021-8891-3312', email: 'supply@tirtasegar.id', city: 'Bekasi' },
  { id: 'SUP-04', name: 'PT Boga Kreasi Sentosa', category_focus: 'Makanan', lead_time_days: 4, reliability_score: 0.93, phone: '031-5920-4418', email: 'po@bogakreasi.id', city: 'Surabaya' },
  { id: 'SUP-05', name: 'PT Bersih Utama Distribusi', category_focus: 'Kebersihan', lead_time_days: 3, reliability_score: 0.95, phone: '021-6642-5590', email: 'orders@bersihutama.id', city: 'Tangerang' },
  { id: 'SUP-06', name: 'CV Griya Perlengkapan Prima', category_focus: 'Perlengkapan Rumah', lead_time_days: 6, reliability_score: 0.89, phone: '024-7611-6620', email: 'grosir@griyaprima.id', city: 'Semarang' },
];

export const PRODUCT_CATALOG = {
  Sembako: [
    ['Beras Ramos Premium 5kg', 'sak', 72000, 14, 18, 12, 0.98],
    ['Beras Pandan Wangi 5kg', 'sak', 78000, 9, 15, 38, 0.95],
    ['Gula Pasir Kristal 1kg', 'pack', 16500, 32, 42, 26, 0.95],
    ['Minyak Goreng Pouch 2L', 'pouch', 34000, 26, 36, 18, 0.98],
    ['Minyak Goreng Botol 1L', 'botol', 18500, 18, 22, 95, 0.95],
    ['Tepung Terigu Segitiga 1kg', 'pack', 13500, 20, 24, 62, 0.95],
    ['Telur Ayam Negeri 1kg', 'kg', 28000, 28, 35, 14, 0.98],
    ['Garam Beryodium 250g', 'pack', 4500, 15, 16, 140, 0.90],
    ['Kecap Manis Refill 550ml', 'pouch', 21000, 14, 18, 28, 0.95],
    ['Saus Sambal Botol 340ml', 'botol', 15000, 12, 16, 70, 0.90],
    ['Saus Tomat Refill 500g', 'pouch', 13000, 8, 10, 48, 0.90],
    ['Kacang Hijau 500g', 'pack', 14000, 6, 8, 36, 0.90],
    ['Kacang Tanah Kupas 500g', 'pack', 17500, 7, 9, 11, 0.90],
    ['Bumbu Kaldu Ayam 250g', 'pack', 11000, 16, 20, 84, 0.95],
    ['Santan Instan 65ml', 'pack', 3800, 25, 32, 19, 0.95],
    ['Margarin Sachet 200g', 'pack', 7200, 14, 18, 52, 0.90],
    ['Tepung Tapioka 500g', 'pack', 8500, 10, 14, 44, 0.90],
    ['Bihun Jagung 320g', 'pack', 9500, 11, 13, 33, 0.90],
    ['Gula Merah Aren 500g', 'pack', 15500, 6, 8, 8, 0.90],
    ['Sarden Kaleng 425g', 'kaleng', 24500, 10, 12, 58, 0.95],
  ],
  Minuman: [
    ['Air Mineral Botol 600ml', 'dus', 42000, 24, 30, 12, 0.98],
    ['Air Mineral Galon 19L', 'galon', 19500, 20, 26, 24, 0.98],
    ['Teh Celup Melati 25s', 'kotak', 8500, 14, 18, 65, 0.95],
    ['Teh Botol Kotak 250ml', 'dus', 68000, 12, 16, 15, 0.95],
    ['Kopi Sachet Hitam 10s', 'renceng', 12000, 22, 28, 16, 0.95],
    ['Kopi Susu Gula Aren RTD', 'botol', 9500, 16, 20, 74, 0.95],
    ['Susu UHT Full Cream 1L', 'kotak', 19000, 18, 22, 11, 0.98],
    ['Susu UHT Cokelat 250ml', 'kotak', 6500, 20, 25, 88, 0.95],
    ['Susu Kental Manis 370g', 'kaleng', 12500, 14, 17, 46, 0.95],
    ['Sirup Cocopandan 460ml', 'botol', 23500, 7, 10, 92, 0.90],
    ['Minuman Isotonik 500ml', 'botol', 7500, 16, 20, 22, 0.95],
    ['Jus Jeruk Kotak 1L', 'kotak', 17000, 8, 11, 31, 0.90],
    ['Minuman Soda Kaleng 330ml', 'kaleng', 6800, 12, 15, 115, 0.90],
    ['Cokelat Bubuk Sachet 10s', 'renceng', 18000, 8, 11, 27, 0.90],
    ['Teh Tarik Instan 5s', 'pack', 14500, 9, 12, 41, 0.90],
    ['Minuman Jahe Hangat 10s', 'pack', 13500, 7, 9, 9, 0.90],
    ['Kopi Tubruk 165g', 'pack', 16000, 11, 14, 54, 0.95],
    ['Air Soda Botol 390ml', 'botol', 5800, 8, 10, 132, 0.90],
    ['Matcha Latte RTD 250ml', 'botol', 11000, 10, 13, 18, 0.90],
    ['Minuman Yogurt 200ml', 'botol', 8200, 12, 15, 39, 0.95],
  ],
  Makanan: [
    ['Mi Instan Goreng 85g', 'dus', 112000, 20, 26, 9, 0.98],
    ['Mi Instan Kuah Soto 75g', 'dus', 108000, 16, 21, 29, 0.95],
    ['Mi Instan Pedas Korea', 'pack', 18500, 12, 15, 14, 0.95],
    ['Biskuit Kelapa 300g', 'pack', 11500, 10, 13, 52, 0.90],
    ['Wafer Cokelat 145g', 'pack', 9800, 14, 17, 68, 0.95],
    ['Keripik Kentang Original 68g', 'pack', 12000, 12, 16, 17, 0.95],
    ['Keripik Singkong Balado 150g', 'pack', 10500, 9, 12, 44, 0.90],
    ['Roti Tawar Gandum', 'pack', 17500, 15, 18, 8, 0.98],
    ['Roti Sobek Cokelat', 'pack', 16000, 10, 13, 25, 0.95],
    ['Selai Kacang 250g', 'jar', 24000, 6, 8, 49, 0.90],
    ['Selai Cokelat Hazelnut 200g', 'jar', 29000, 5, 7, 13, 0.90],
    ['Sereal Jagung 275g', 'kotak', 26500, 7, 9, 34, 0.90],
    ['Oatmeal Instan 400g', 'pack', 22000, 8, 10, 61, 0.90],
    ['Kacang Atom Bawang 120g', 'pack', 9200, 11, 14, 77, 0.90],
    ['Crackers Asin 240g', 'pack', 11000, 9, 11, 38, 0.90],
    ['Permen Mint 125g', 'pack', 7800, 10, 12, 145, 0.90],
    ['Cokelat Batang 65g', 'batang', 14500, 13, 16, 21, 0.95],
    ['Makaroni Instan 60g', 'pack', 7500, 11, 14, 53, 0.90],
    ['Abone Sapi 100g', 'pack', 28500, 4, 6, 7, 0.90],
    ['Nugget Ayam 500g', 'pack', 44000, 9, 12, 26, 0.95],
  ],
  Kebersihan: [
    ['Sabun Mandi Cair Refill 450ml', 'pouch', 24500, 11, 14, 15, 0.95],
    ['Sabun Mandi Batang 80g', 'batang', 4800, 18, 22, 92, 0.95],
    ['Shampoo Anti Ketombe 170ml', 'botol', 22000, 9, 12, 19, 0.95],
    ['Pasta Gigi Herbal 190g', 'tube', 16500, 12, 15, 58, 0.95],
    ['Sikat Gigi Medium 3s', 'pack', 15000, 8, 10, 47, 0.90],
    ['Deterjen Bubuk 800g', 'pack', 21000, 15, 19, 11, 0.95],
    ['Deterjen Cair Refill 750ml', 'pouch', 23500, 14, 18, 33, 0.95],
    ['Pewangi Pakaian 800ml', 'pouch', 14000, 12, 15, 64, 0.90],
    ['Sabun Cuci Piring Jeruk 780ml', 'pouch', 16500, 16, 21, 14, 0.95],
    ['Pembersih Lantai Pine 780ml', 'pouch', 15500, 11, 14, 42, 0.90],
    ['Pembersih Kaca Botol 440ml', 'botol', 13000, 6, 8, 76, 0.90],
    ['Cairan Disinfektan 500ml', 'botol', 24000, 8, 10, 12, 0.95],
    ['Hand Sanitizer Gel 100ml', 'botol', 11500, 9, 12, 110, 0.90],
    ['Tisu Wajah 250 Sheet', 'pack', 12500, 19, 24, 18, 0.95],
    ['Tisu Basah Antiseptik 50s', 'pack', 14000, 10, 13, 39, 0.90],
    ['Tisu Dapur Roll 2s', 'pack', 16500, 8, 10, 29, 0.90],
    ['Pemutih Pakaian 500ml', 'botol', 9500, 6, 8, 54, 0.90],
    ['Karbol Wangi 750ml', 'pouch', 14500, 7, 9, 21, 0.90],
    ['Kamper Lemari 5s', 'pack', 13500, 5, 7, 68, 0.90],
    ['Pengharum Ruangan Gel', 'pcs', 15000, 7, 9, 10, 0.90],
  ],
  'Perlengkapan Rumah': [
    ['Baterai AA Alkaline 4s', 'pack', 22000, 9, 12, 14, 0.95],
    ['Baterai AAA Alkaline 4s', 'pack', 21000, 7, 9, 44, 0.90],
    ['Lampu LED 9W Putih', 'pcs', 28000, 8, 10, 12, 0.95],
    ['Lampu LED 12W Putih', 'pcs', 34000, 6, 8, 36, 0.90],
    ['Kantong Sampah Hitam 50x75', 'roll', 13500, 11, 14, 22, 0.95],
    ['Plastik Wrap Makanan 30m', 'roll', 19500, 5, 7, 51, 0.90],
    ['Aluminium Foil 7m', 'roll', 21500, 4, 6, 62, 0.90],
    ['Spons Cuci Piring 3s', 'pack', 9500, 12, 15, 74, 0.90],
    ['Sapu Ijuk Gagang Kayu', 'pcs', 26000, 4, 5, 16, 0.90],
    ['Pel Lantai Microfiber', 'pcs', 48000, 3, 5, 29, 0.90],
    ['Ember Plastik 18L', 'pcs', 32000, 3, 4, 41, 0.90],
    ['Gantungan Baju 10s', 'pack', 18000, 6, 8, 57, 0.90],
    ['Jepitan Jemuran 20s', 'pack', 14000, 5, 7, 83, 0.90],
    ['Korek Api Gas 5s', 'pack', 11000, 10, 13, 18, 0.95],
    ['Lilin Putih Darurat 8s', 'pack', 12500, 6, 8, 49, 0.90],
    ['Lem Super Serbaguna 3g', 'tube', 8500, 8, 10, 112, 0.90],
    ['Lakban Bening 48mm', 'roll', 12000, 7, 9, 34, 0.90],
    ['Gunting Serbaguna Stainless', 'pcs', 19000, 4, 5, 9, 0.90],
    ['Botol Minum BPA Free 750ml', 'pcs', 36000, 5, 7, 27, 0.90],
    ['Stop Kontak 4 Lubang 3m', 'pcs', 54000, 4, 6, 11, 0.95],
  ],
};

export function supplierForCategory(category, index) {
  if (category === 'Sembako') return index % 3 === 0 ? 'SUP-02' : 'SUP-01';
  if (category === 'Minuman') return 'SUP-03';
  if (category === 'Makanan') return 'SUP-04';
  if (category === 'Kebersihan') return 'SUP-05';
  return 'SUP-06';
}

export function buildSeedProducts(nowIso = new Date().toISOString()) {
  const supplierLead = Object.fromEntries(SUPPLIERS.map((s) => [s.id, s.lead_time_days]));
  const catPrefix = {
    Sembako: 'SMB',
    Minuman: 'MNM',
    Makanan: 'MKN',
    Kebersihan: 'KBR',
    'Perlengkapan Rumah': 'PRM',
  };

  const rows = [];
  let seq = 1;
  const baseMs = Date.parse(nowIso) || Date.now();
  for (const [category, items] of Object.entries(PRODUCT_CATALOG)) {
    items.forEach((item, idx) => {
      const [name, unit, unitCost, avgDemand, , stock, serviceLevel] = item;
      const sku = `${catPrefix[category]}-${String(seq).padStart(3, '0')}`;
      const supplierId = supplierForCategory(category, idx);
      const leadTime = supplierLead[supplierId];
      const sellingPrice = Math.round((unitCost * 1.22) / 100) * 100;
      const daysAgo = (idx * 3 + seq) % 21;
      const lastRestocked = new Date(baseMs - daysAgo * 86400000).toISOString();
      const std = Math.max(1, Math.round(avgDemand * (0.22 + (idx % 4) * 0.05) * 10) / 10);
      rows.push({
        sku,
        name,
        category,
        unit,
        supplier_id: supplierId,
        unit_cost: unitCost,
        selling_price: sellingPrice,
        current_stock: stock,
        avg_daily_demand: avgDemand,
        demand_std_dev: std,
        lead_time_days: leadTime,
        service_level: serviceLevel,
        ordering_cost: category === 'Sembako' ? 75000 : 50000,
        holding_cost_rate: 0.2,
        last_restocked_at: lastRestocked,
        updated_at: nowIso,
      });
      seq += 1;
    });
  }
  return rows;
}
