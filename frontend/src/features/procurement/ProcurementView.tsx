import React, { useState } from 'react';
import { Bot, Check, ShieldCheck, X } from 'lucide-react';
import type { PurchaseOrder } from '../../types';
import { formatRp } from '../../lib/api';

interface Props {
  orders: PurchaseOrder[];
  onDecidePO: (poId: string, decision: 'APPROVED' | 'REJECTED', note?: string) => Promise<void>;
  onAskAI: (prompt: string) => void;
}

export default function ProcurementView({ orders, onDecidePO, onAskAI }: Props) {
  const [filter, setFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('ALL');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const filtered = filter === 'ALL' ? orders : orders.filter((o) => o.status === filter);
  const pendingCount = orders.filter((o) => o.status === 'PENDING').length;

  const handleDecision = async (poId: string, decision: 'APPROVED' | 'REJECTED') => {
    setBusyId(poId);
    try {
      await onDecidePO(poId, decision, notes[poId] || '');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div className="kpi-icon-wrap" style={{ background: '#ecfdf5', color: '#059669' }}>
            <ShieldCheck size={19} />
          </div>
          <div>
            <div style={{ fontWeight: 700, color: '#0f2f3a' }}>
              Persetujuan Pesanan Pembelian ({pendingCount} Menunggu Persetujuan)
            </div>
            <div style={{ fontSize: '0.8rem', color: '#64748b' }}>
              Setiap pesanan pembelian harus melalui persetujuan pengguna sebelum diproses. Stok inventori hanya akan diperbarui setelah pesanan disetujui. Pesanan yang ditolak tidak akan mengubah data stok.
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {(['ALL', 'PENDING', 'APPROVED', 'REJECTED'] as const).map((st) => (
            <button
              key={st}
              className={`btn btn-sm ${filter === st ? 'btn-primary' : ''}`}
              onClick={() => setFilter(st)}
            >
              {st}
            </button>
          ))}
          <button
            className="btn btn-sm btn-emerald"
            onClick={() => onAskAI('Buatkan draft PO untuk 5 SKU paling kritis saat ini')}
          >
            <Bot size={14} /> Buat Draft PO dengan AI
          </button>
        </div>
      </div>

      {filtered.length === 0 && (
        <div className="card" style={{ textAlign: 'center', padding: 36, color: '#64748b' }}>
          Belum ada Purchase Order dengan status <b>{filter}</b>. Minta AI Agent untuk membuat Draft PO baru.
        </div>
      )}

      {filtered.map((po) => (
        <div className="card" key={po.id} style={{ borderLeft: `4px solid ${po.status === 'PENDING' ? '#f59e0b' : po.status === 'APPROVED' ? '#10b981' : '#ef4444'}` }}>
          <div className="card-header">
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="mono" style={{ fontWeight: 800, fontSize: '1rem', color: '#0f2f3a' }}>{po.id}</span>
                <span className={`badge ${po.status}`}>{po.status}</span>
                <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>{po.supplier_name}</span>
              </div>
              <div style={{ fontSize: '0.76rem', color: '#64748b', marginTop: 3 }}>
                Dibuat: {new Date(po.created_at).toLocaleString('id-ID')} · Lead time: {po.lead_time_days || '-'} hari · {po.notes}
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: '0.72rem', color: '#64748b' }}>Total Nilai PO</div>
              <div style={{ fontSize: '1.2rem', fontWeight: 800, color: '#0f2f3a' }}>{formatRp(po.total_amount)}</div>
            </div>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>Produk</th>
                  <th title="Economic Order Quantity — jumlah pesan paling ekonomis">
                    Qty Order (EOQ)<span className="th-sub">Jml Pesan Ekonomis</span>
                  </th>
                  <th title="Reorder Point — batas stok untuk pesan ulang saat PO dibuat">
                    ROP Snapshot<span className="th-sub">Batas Pesan Saat PO</span>
                  </th>
                  <th>Harga Satuan</th>
                  <th>Subtotal</th>
                </tr>
              </thead>
              <tbody>
                {po.items.map((item) => (
                  <tr key={item.id}>
                    <td className="mono" style={{ fontWeight: 600 }}>{item.sku}</td>
                    <td style={{ fontWeight: 600 }}>{item.product_name}</td>
                    <td className="mono" style={{ fontWeight: 700, color: '#059669' }}>+{item.quantity}</td>
                    <td className="mono">{item.rop_snapshot}</td>
                    <td className="mono">{formatRp(item.unit_cost)}</td>
                    <td className="mono" style={{ fontWeight: 600 }}>{formatRp(item.subtotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {po.status === 'PENDING' ? (
            <div style={{ display: 'flex', gap: 10, marginTop: 14, alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                className="input"
                style={{ flex: '1 1 240px' }}
                placeholder="Catatan keputusan (opsional)..."
                value={notes[po.id] || ''}
                onChange={(e) => setNotes((prev) => ({ ...prev, [po.id]: e.target.value }))}
              />
              <button
                className="btn btn-emerald"
                disabled={busyId === po.id}
                onClick={() => handleDecision(po.id, 'APPROVED')}
              >
                <Check size={15} /> Approve & Tambah Stok
              </button>
              <button
                className="btn btn-danger"
                disabled={busyId === po.id}
                onClick={() => handleDecision(po.id, 'REJECTED')}
              >
                <X size={15} /> Reject
              </button>
            </div>
          ) : (
            <div style={{ marginTop: 12, fontSize: '0.8rem', color: po.status === 'APPROVED' ? '#059669' : '#be123c', fontWeight: 600 }}>
              Keputusan ({po.decided_at ? new Date(po.decided_at).toLocaleString('id-ID') : '-'}): {po.decision_note || po.status}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
