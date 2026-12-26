# Smart Inventory Management Agent

Sistem manajemen inventori pintar berbasis **Node.js**, **React + Vite**, dan mendukung **Vercel + Supabase (PostgreSQL)** maupun **SQLite lokal** untuk pengembangan di komputer.

## Fitur Utama
1. **Pengelolaan Data Produk Lengkap (CRUD):** Tambah, edit, dan hapus produk langsung dari website (tersimpan ke database).
2. **Perhitungan Otomatis & Konsisten:** Safety Stock, ROP, dan EOQ dihitung ulang secara otomatis oleh backend setiap kali data produk berubah. Rekomendasi jumlah pesanan dari AI, kartu EOQ, dan Draft PO selalu konsisten berdasarkan nilai **EOQ**.
3. **AI Agent Workspace Sederhana:** Respons Gemini ringkas (maksimal 6 baris), bahasa natural tanpa rumus LaTeX mentah, dan tidak mengulang rumus yang sudah tampil pada kartu.
4. **Persetujuan Pesanan Pembelian (PO):** Setiap Draft PO berstatus `PENDING`. Stok di database hanya bertambah setelah pesanan disetujui (**Approve**).

---

## Deploy Gratis ke Vercel + Supabase (Tanpa Kartu Kredit & Data Permanen)

### Langkah 1 — Buat Database di Supabase
1. Daftar/login di https://supabase.com (gratis, tanpa kartu kredit) lalu klik **New Project**.
2. Setelah proyek selesai dibuat, buka menu **SQL Editor** → **New Query**.
3. Salin seluruh isi file [`supabase/schema.sql`](supabase/schema.sql), tempel ke SQL Editor, lalu klik **Run**.
   - Ini otomatis membuat semua tabel, fungsi transaksi atomik `decide_purchase_order`, mengaktifkan RLS, dan mengisi data awal (6 supplier + 100 SKU + 1 PO historis).
4. Buka **Project Settings** → **API** (atau **API Keys**), lalu catat dua nilai ini:
   - **`Project URL`** → untuk `SUPABASE_URL`
   - **`service_role` secret key** → untuk `SUPABASE_SERVICE_ROLE_KEY` *(jangan gunakan kunci `anon` / publik di sini dan jangan bagikan ke frontend)*.

### Langkah 2 — Upload Proyek ke GitHub
1. Buat repository baru di GitHub (disarankan Private).
2. Pastikan file `.env` dan `database/*.db` **tidak** ikut ter-upload (sudah diabaikan oleh `.gitignore`).
3. Push seluruh folder proyek ke repository GitHub tersebut.

### Langkah 3 — Deploy ke Vercel
1. Daftar/login di https://vercel.com menggunakan akun GitHub (gratis, tanpa kartu kredit).
2. Klik **Add New...** → **Project**, lalu import repository GitHub proyek Anda.
3. Konfigurasi build sudah otomatis terbaca dari [`vercel.json`](vercel.json).
4. Buka bagian **Environment Variables**, lalu tambahkan:
   | Name | Value |
   |---|---|
   | `SUPABASE_URL` | `https://xxxxx.supabase.co` |
   | `SUPABASE_SERVICE_ROLE_KEY` | `eyJ...` (dari Supabase Project Settings → API) |
   | `GEMINI_API_KEY` | API key Gemini Anda dari Google AI Studio |
   | `FALLBACK_MODEL_CHAIN` | `gemini-3.8-flash,gemini-3.5-flash-lite,deterministic-fallback` |
   | `APP_PASSWORD` | *(opsional tapi disarankan)* kata sandi untuk melindungi akses website |
5. Klik **Deploy**. Setelah selesai, buka URL Vercel Anda dan cek endpoint `/api/health` — pastikan tertulis `"db_provider": "supabase"`.

---

## Menjalankan di Komputer Lokal

### Persyaratan
- Node.js versi **>= 22.13**
- npm

### Langkah
1. Instal dependensi root dan frontend:
   ```powershell
   npm install
   npm --prefix frontend ci --include=dev
   npm --prefix frontend run build
   ```
2. Salin `.env.example` menjadi `.env`, lalu isi `GEMINI_API_KEY`:
   ```powershell
   Copy-Item .env.example .env
   ```
   - Jika `SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY` **diisi**, server lokal akan langsung terhubung ke database **Supabase**.
   - Jika **dikosongkan**, server lokal otomatis memakai **SQLite** (`database/smart_inventory.db`).
3. Jalankan server:
   ```powershell
   npm start
   ```
   Atau klik dua kali `start.bat`. Buka `http://localhost:3001`.

### Menjalankan Pengujian
```powershell
npm test
```

## Endpoint API Utama
- `GET /api/health` — status server, provider database (`supabase` / `sqlite`), & status Gemini
- `GET /api/products` — daftar produk dengan perhitungan SS, ROP, EOQ
- `POST /api/products` — tambah produk baru
- `PUT /api/products/:sku` — edit produk & hitung ulang SS/ROP/EOQ
- `DELETE /api/products/:sku` — hapus produk (dilindungi jika ada riwayat PO)
- `GET /api/suppliers` — daftar supplier
- `GET /api/dashboard` — ringkasan dashboard
- `GET /api/purchase-orders` / `POST /api/purchase-orders/draft` / `POST /api/purchase-orders/:id/decide` — pengelolaan PO & approval atomik
- `POST /api/agent/stream` — streaming AI Agent Workspace
- `GET /api/export?type=laporan|stok|kritis|po` — ekspor laporan Excel (`.xlsx`)
