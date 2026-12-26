import React, { useMemo, useState } from 'react';
import { Bot, PackagePlus, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import type { Product, ProductInput, Supplier } from '../../types';
import { formatRp, statusLabel } from '../../lib/api';

interface Props {
  products: Product[];
  suppliers: Supplier[];
  onDraftPO: (skus: string[]) => Promise<void>;
  onAskAI: (prompt: string) => void;
  onCreateProduct: (payload: ProductInput) => Promise<void>;
  onUpdateProduct: (sku: string, payload: Partial<ProductInput>) => Promise<void>;
  onDeleteProduct: (sku: string) => Promise<void>;
}

const CATEGORIES = ['Sembako', 'Minuman', 'Makanan', 'Kebersihan', 'Perlengkapan Rumah'];

interface FormState {
  sku: string;
  name: string;
  category: string;
  unit: string;
  supplier_id: string;
  unit_cost: string;
  selling_price: string;
  current_stock: string;
  avg_daily_demand: string;
  demand_std_dev: string;
  lead_time_days: string;
  service_level: string;
}

const emptyForm = (suppliers: Supplier[]): FormState => ({
  sku: '',
  name: '',
  category: 'Sembako',
  unit: 'pcs',
  supplier_id: suppliers[0]?.id || 'SUP-01',
  unit_cost: '',
  selling_price: '',
  current_stock: '0',
  avg_daily_demand: '10',
  demand_std_dev: '',
  lead_time_days: String(suppliers[0]?.lead_time_days || 3),
  service_level: '0.95',
});

export default function InventoryView({
  products,
  suppliers,
  onDraftPO,
  onAskAI,
  onCreateProduct,
  onUpdateProduct,
  onDeleteProduct,
}: Props) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [sortBy, setSortBy] = useState<'urgency' | 'days_of_supply' | 'value'>('urgency');
  const [selected, setSelected] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);

  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingSku, setEditingSku] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(() => emptyForm(suppliers));
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingSku, setDeletingSku] = useState<string | null>(null);

  const filtered = useMemo(() => {
    let list = [...products];
    if (category !== 'ALL') list = list.filter((p) => p.category === category);
    if (status === 'LOW') {
      list = list.filter((p) => ['OUT_OF_STOCK', 'CRITICAL', 'REORDER'].includes(p.status));
    } else if (status !== 'ALL') {
      list = list.filter((p) => p.status === status);
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (p) =>
          p.sku.toLowerCase().includes(q) ||
          p.name.toLowerCase().includes(q) ||
          p.supplier_name.toLowerCase().includes(q)
      );
    }
    if (sortBy === 'urgency') list.sort((a, b) => b.urgency_score - a.urgency_score);
    if (sortBy === 'days_of_supply') list.sort((a, b) => a.days_of_supply - b.days_of_supply);
    if (sortBy === 'value') list.sort((a, b) => b.stock_value - a.stock_value);
    return list;
  }, [products, category, status, search, sortBy]);

  const toggleSelect = (sku: string) => {
    setSelected((prev) => (prev.includes(sku) ? prev.filter((s) => s !== sku) : [...prev, sku]));
  };

  const handleBulkDraft = async () => {
    if (!selected.length) return;
    setCreating(true);
    try {
      await onDraftPO(selected);
      setSelected([]);
    } finally {
      setCreating(false);
    }
  };

  const openCreateModal = () => {
    setForm(emptyForm(suppliers));
    setEditingSku(null);
    setFormError(null);
    setModalMode('create');
  };

  const openEditModal = (p: Product) => {
    setForm({
      sku: p.sku,
      name: p.name,
      category: p.category,
      unit: p.unit,
      supplier_id: p.supplier_id,
      unit_cost: String(p.unit_cost),
      selling_price: String(p.selling_price),
      current_stock: String(p.current_stock),
      avg_daily_demand: String(p.avg_daily_demand),
      demand_std_dev: String(p.demand_std_dev),
      lead_time_days: String(p.lead_time_days),
      service_level: String(p.service_level),
    });
    setEditingSku(p.sku);
    setFormError(null);
    setModalMode('edit');
  };

  const closeModal = () => {
    if (saving) return;
    setModalMode(null);
    setEditingSku(null);
    setFormError(null);
  };

  const updateField = (key: keyof FormState, value: string) => {
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      if (key === 'supplier_id' && modalMode === 'create') {
        const sup = suppliers.find((s) => s.id === value);
        if (sup) next.lead_time_days = String(sup.lead_time_days);
      }
      return next;
    });
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const name = form.name.trim();
    const unit = form.unit.trim();
    const unitCost = Number(form.unit_cost);
    const currentStock = Number(form.current_stock);
    const avgDemand = Number(form.avg_daily_demand);

    if (!name) return setFormError('Nama produk wajib diisi.');
    if (!unit) return setFormError('Satuan unit wajib diisi.');
    if (!Number.isFinite(unitCost) || unitCost <= 0) return setFormError('Harga beli harus lebih dari 0.');
    if (!Number.isFinite(currentStock) || currentStock < 0) return setFormError('Stok saat ini tidak boleh negatif.');
    if (!Number.isFinite(avgDemand) || avgDemand <= 0) return setFormError('Permintaan harian harus lebih dari 0.');

    const payload: ProductInput = {
      name,
      category: form.category,
      unit,
      supplier_id: form.supplier_id,
      unit_cost: unitCost,
      current_stock: currentStock,
      avg_daily_demand: avgDemand,
      lead_time_days: form.lead_time_days ? Number(form.lead_time_days) : undefined,
      service_level: form.service_level ? Number(form.service_level) : 0.95,
      selling_price: form.selling_price ? Number(form.selling_price) : undefined,
      demand_std_dev: form.demand_std_dev ? Number(form.demand_std_dev) : undefined,
    };

    if (modalMode === 'create' && form.sku.trim()) {
      payload.sku = form.sku.trim().toUpperCase();
    }

    setSaving(true);
    try {
      if (modalMode === 'create') {
        await onCreateProduct(payload);
      } else if (modalMode === 'edit' && editingSku) {
        await onUpdateProduct(editingSku, payload);
      }
      setModalMode(null);
      setEditingSku(null);
    } catch (err: any) {
      setFormError(err.message || 'Gagal menyimpan data produk.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (p: Product) => {
    if (!window.confirm(`Hapus produk "${p.name}" (${p.sku}) dari database? Tindakan ini tidak dapat dibatalkan.`)) {
      return;
    }
    setDeletingSku(p.sku);
    try {
      await onDeleteProduct(p.sku);
      setSelected((prev) => prev.filter((s) => s !== p.sku));
    } finally {
      setDeletingSku(null);
    }
  };

  return (
    <div className="card">
      <div className="card-header" style={{ flexWrap: 'wrap' }}>
        <div>
          <h2 className="card-title">Data Produk Inventori ({filtered.length} / {products.length} SKU)</h2>
          <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: 2 }}>
            Tambah, edit, atau hapus produk langsung dari website. Safety Stock, ROP, dan EOQ dihitung ulang otomatis oleh backend.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {selected.length > 0 && (
            <>
              <button className="btn btn-sm btn-emerald" onClick={handleBulkDraft} disabled={creating}>
                <PackagePlus size={14} /> Draft PO ({selected.length} SKU)
              </button>
              <button
                className="btn btn-sm btn-primary"
                onClick={() => onAskAI(`Analisis dan buatkan draft PO untuk SKU berikut: ${selected.join(', ')}`)}
              >
                <Bot size={14} /> Kirim ke AI
              </button>
            </>
          )}
          <button className="btn btn-sm btn-primary" onClick={openCreateModal}>
            <Plus size={14} /> Tambah Barang
          </button>
        </div>
      </div>

      <div className="filter-bar">
        <div style={{ position: 'relative', flex: '1 1 240px', maxWidth: 340 }}>
          <Search size={15} style={{ position: 'absolute', left: 10, top: 10, color: '#64748b' }} />
          <input
            className="input"
            style={{ width: '100%', paddingLeft: 32 }}
            placeholder="Cari SKU, nama produk, atau supplier..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="ALL">Semua Kategori</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <select className="select" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="ALL">Semua Status</option>
          <option value="LOW">Berisiko (Kritis + Reorder)</option>
          <option value="CRITICAL">Kritis</option>
          <option value="REORDER">Reorder</option>
          <option value="SAFE">Aman</option>
          <option value="OVERSTOCK">Overstock</option>
        </select>
        <select className="select" value={sortBy} onChange={(e) => setSortBy(e.target.value as any)}>
          <option value="urgency">Urut: Urgensi</option>
          <option value="days_of_supply">Urut: Sisa Hari Terpendek</option>
          <option value="value">Urut: Nilai Modal Tertinggi</option>
        </select>
      </div>

      <div className="glossary-bar">
        <span><strong>SS</strong> = Safety Stock (stok cadangan pengaman)</span>
        <span><strong>ROP</strong> = Reorder Point (batas stok untuk pesan ulang)</span>
        <span><strong>EOQ</strong> = Economic Order Quantity (jumlah pesan paling ekonomis)</span>
        <span><strong>DoS</strong> = Days of Supply (perkiraan sisa hari stok bertahan)</span>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th style={{ width: 32 }} />
              <th>SKU</th>
              <th>Produk</th>
              <th>Kategori</th>
              <th>Stok</th>
              <th title="Safety Stock — stok cadangan pengaman">
                SS<span className="th-sub">Stok Aman</span>
              </th>
              <th title="Reorder Point — batas stok untuk mulai pesan ulang">
                ROP<span className="th-sub">Titik Pesan</span>
              </th>
              <th title="Economic Order Quantity — jumlah pemesanan paling ekonomis">
                EOQ<span className="th-sub">Jml Pesan</span>
              </th>
              <th title="Days of Supply — perkiraan berapa hari stok bertahan">
                DoS<span className="th-sub">Sisa Hari</span>
              </th>
              <th>Nilai Stok</th>
              <th>Status</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((p) => {
              const barColor =
                p.status === 'CRITICAL' || p.status === 'OUT_OF_STOCK'
                  ? '#ef4444'
                  : p.status === 'REORDER'
                  ? '#f59e0b'
                  : p.status === 'OVERSTOCK'
                  ? '#0284c7'
                  : '#10b981';
              const ratio = Math.min(100, Math.round((p.current_stock / Math.max(1, p.rop * 1.4)) * 100));
              return (
                <tr key={p.sku}>
                  <td>
                    <input
                      type="checkbox"
                      checked={selected.includes(p.sku)}
                      onChange={() => toggleSelect(p.sku)}
                    />
                  </td>
                  <td className="mono" style={{ fontWeight: 600 }}>{p.sku}</td>
                  <td>
                    <div style={{ fontWeight: 600 }}>{p.name}</div>
                    <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                      {p.supplier_name} · LT {p.lead_time_days} hr
                    </div>
                  </td>
                  <td>{p.category}</td>
                  <td>
                    <div style={{ fontWeight: 700 }}>{p.current_stock} {p.unit}</div>
                    <div className="progress-track" style={{ width: 64, height: 5, marginRight: 0 }}>
                      <div className="progress-fill" style={{ width: `${ratio}%`, background: barColor }} />
                    </div>
                  </td>
                  <td className="mono">{p.safety_stock}</td>
                  <td className="mono">{p.rop}</td>
                  <td className="mono" style={{ fontWeight: 600 }}>{p.eoq}</td>
                  <td className="mono">{p.days_of_supply} hr</td>
                  <td className="mono">{formatRp(p.stock_value)}</td>
                  <td><span className={`badge ${p.status}`}>{statusLabel(p.status)}</span></td>
                  <td>
                    <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                      <button
                        className="btn btn-sm"
                        title="Edit Barang"
                        onClick={() => openEditModal(p)}
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        className="btn btn-sm btn-danger"
                        title="Hapus Barang"
                        disabled={deletingSku === p.sku}
                        onClick={() => handleDelete(p)}
                      >
                        <Trash2 size={13} />
                      </button>
                      <button
                        className="btn btn-sm"
                        onClick={() => onAskAI(`Hitung detail Safety Stock, ROP, dan EOQ untuk ${p.sku}`)}
                      >
                        Analisis
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={12} style={{ textAlign: 'center', padding: 28, color: '#64748b' }}>
                  Tidak ada produk yang cocok dengan filter pencarian.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {modalMode && (
        <div className="modal-backdrop" onClick={closeModal}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{modalMode === 'create' ? 'Tambah Barang Baru' : `Edit Barang — ${editingSku}`}</h3>
              <button className="btn btn-sm" onClick={closeModal} aria-label="Tutup">
                <X size={15} />
              </button>
            </div>
            <form onSubmit={handleSubmitForm} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
              <div className="modal-body">
                {formError && <div className="form-error">{formError}</div>}
                <div className="form-grid">
                  <label className="form-field">
                    SKU {modalMode === 'create' ? '(opsional, otomatis jika kosong)' : ''}
                    <input
                      className="input mono"
                      placeholder="Contoh: SMB-021"
                      value={form.sku}
                      disabled={modalMode === 'edit'}
                      onChange={(e) => updateField('sku', e.target.value)}
                    />
                  </label>
                  <label className="form-field">
                    Kategori *
                    <select
                      className="select"
                      value={form.category}
                      onChange={(e) => updateField('category', e.target.value)}
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                  <label className="form-field full">
                    Nama Produk *
                    <input
                      className="input"
                      placeholder="Contoh: Beras Organik 5kg"
                      value={form.name}
                      onChange={(e) => updateField('name', e.target.value)}
                      required
                    />
                  </label>
                  <label className="form-field">
                    Satuan (Unit) *
                    <input
                      className="input"
                      placeholder="kg, pcs, pack, dus, botol..."
                      value={form.unit}
                      onChange={(e) => updateField('unit', e.target.value)}
                      required
                    />
                  </label>
                  <label className="form-field">
                    Supplier *
                    <select
                      className="select"
                      value={form.supplier_id}
                      onChange={(e) => updateField('supplier_id', e.target.value)}
                    >
                      {suppliers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} (LT {s.lead_time_days} hr)
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="form-field">
                    Harga Beli (Rp) *
                    <input
                      type="number"
                      min={1}
                      className="input"
                      value={form.unit_cost}
                      onChange={(e) => updateField('unit_cost', e.target.value)}
                      required
                    />
                  </label>
                  <label className="form-field">
                    Harga Jual (Rp, opsional)
                    <input
                      type="number"
                      min={0}
                      className="input"
                      placeholder="Otomatis +22% jika kosong"
                      value={form.selling_price}
                      onChange={(e) => updateField('selling_price', e.target.value)}
                    />
                  </label>
                  <label className="form-field">
                    Stok Saat Ini *
                    <input
                      type="number"
                      min={0}
                      className="input"
                      value={form.current_stock}
                      onChange={(e) => updateField('current_stock', e.target.value)}
                      required
                    />
                  </label>
                  <label className="form-field">
                    Rata-rata Demand Harian *
                    <input
                      type="number"
                      min={0.1}
                      step="0.1"
                      className="input"
                      value={form.avg_daily_demand}
                      onChange={(e) => updateField('avg_daily_demand', e.target.value)}
                      required
                    />
                  </label>
                  <label className="form-field">
                    Std Dev Demand (opsional)
                    <input
                      type="number"
                      min={0}
                      step="0.1"
                      className="input"
                      placeholder="Otomatis 25% demand jika kosong"
                      value={form.demand_std_dev}
                      onChange={(e) => updateField('demand_std_dev', e.target.value)}
                    />
                  </label>
                  <label className="form-field">
                    Lead Time (Hari)
                    <input
                      type="number"
                      min={1}
                      className="input"
                      value={form.lead_time_days}
                      onChange={(e) => updateField('lead_time_days', e.target.value)}
                    />
                  </label>
                  <label className="form-field">
                    Target Service Level
                    <select
                      className="select"
                      value={form.service_level}
                      onChange={(e) => updateField('service_level', e.target.value)}
                    >
                      <option value="0.9">90%</option>
                      <option value="0.95">95%</option>
                      <option value="0.98">98%</option>
                      <option value="0.99">99%</option>
                    </select>
                  </label>
                </div>
                <div style={{ fontSize: '0.75rem', color: '#64748b' }}>
                  Setelah disimpan, Safety Stock, ROP, EOQ, dan status stok akan dihitung ulang secara otomatis oleh server.
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn" onClick={closeModal} disabled={saving}>
                  Batal
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Menyimpan...' : modalMode === 'create' ? 'Simpan Barang' : 'Simpan Perubahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
