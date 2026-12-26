# MASTER PROMPT — Smart Inventory Management Agent (Agent Harness)

Bangun sistem **Smart Inventory Management Agent** berbasis **Custom Agent Harness** untuk toko grosir/minimarket dengan 100 SKU (5 kategori: Sembako, Minuman, Makanan, Kebersihan, Perlengkapan Rumah).

## Prinsip Utama
1. **Deterministic Tools First:** Safety Stock, ROP, EOQ, dan update stok SQLite dihitung oleh kode deterministik, bukan ditebak LLM.
2. **Human-in-the-Loop:** Draft Purchase Order (PO) wajib melalui persetujuan manusia (`APPROVED` / `REJECTED`).
3. **Model Fallback:** Integrasi Gemini API gratis dengan rantai fallback otomatis jika kuota/jaringan bermasalah.
4. **Auditability:** Setiap pemanggilan tool dicatat ke Execution Trace.
