import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Boxes,
  CheckCircle2,
  PackagePlus,
  Sliders,
  TrendingUp,
} from 'lucide-react';
import type { DashboardSummary } from '../../types';
import { api, formatRp, statusLabel } from '../../lib/api';

interface Props {
  summary: DashboardSummary | null;
  onAskAI: (prompt: string) => void;
  onDraftPO: (skus: string[]) => Promise<void>;
  onNavigate: (tab: 'dashboard' | 'inventory' | 'agent' | 'po') => void;
}

export default function DashboardView({ summary, onAskAI, onDraftPO, onNavigate }: Props) {
  const [demandPct, setDemandPct] = useState(25);
  const [leadDelta, setLeadDelta] = useState(1);
  const [simResult, setSimResult] = useState<any>(null);
  const [simLoading, setSimLoading] = useState(false);

  if (!summary) {
    return <div className="card">Memuat ringkasan inventori...</div>;
  }

  const runQuickSim = async () => {
    setSimLoading(true);
    try {
      const res = await api.simulate({ demand_change_pct: demandPct, lead_time_delta_days: leadDelta });
      setSimResult(res);
    } finally {
      setSimLoading(false);
    }
  };

  return (
    <div>
      {/* KPI Strip */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-top">
            <span>Skor Kesehatan Inventori</span>
            <div className="kpi-icon-wrap" style={{ background: '#ecfdf5', color: '#059669' }}>
              <CheckCircle2 size={17} />
            </div>
          </div>
          <div className="kpi-value">{summary.health_score}/100</div>
          <div className="kpi-sub">{summary.total_skus} SKU aktif · {summary.total_units.toLocaleString('id-ID')} unit</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span>SKU Kritis & Reorder</span>
            <div className="kpi-icon-wrap" style={{ background: '#fef2f2', color: '#be123c' }}>
              <AlertTriangle size={17} />
            </div>
          </div>
          <div className="kpi-value" style={{ color: '#be123c' }}>
            {summary.status_counts.CRITICAL + summary.status_counts.OUT_OF_STOCK}{' '}
            <span style={{ fontSize: '0.95rem', fontWeight: 600, color: '#b45309' }}>
              (+{summary.status_counts.REORDER} reorder)
            </span>
          </div>
          <div className="kpi-sub">Est. anggaran restok {formatRp(summary.estimated_restock_budget)}</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span>Nilai Modal Stok</span>
            <div className="kpi-icon-wrap" style={{ background: '#f0f9ff', color: '#0284c7' }}>
              <Boxes size={17} />
            </div>
          </div>
          <div className="kpi-value" style={{ fontSize: '1.35rem' }}>{formatRp(summary.total_stock_value)}</div>
          <div className="kpi-sub">{summary.status_counts.OVERSTOCK} SKU terdeteksi overstock</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span>Draft PO Menunggu Approval</span>
            <div className="kpi-icon-wrap" style={{ background: '#fffbeb', color: '#b45309' }}>
              <TrendingUp size={17} />
            </div>
          </div>
          <div className="kpi-value">{summary.pending_po_count}</div>
          <div className="kpi-sub">
            {summary.pending_po_count > 0 ? formatRp(summary.pending_po_amount) : `${summary.trace_count} trace eksekusi tersimpan`}
          </div>
        </div>
      </div>

      {/* Category Health + Proactive AI / Simulator */}
      <div className="two-col">
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Kesehatan Stok per Kategori ({summary.total_skus} SKU)</h2>
            <button className="btn btn-sm" onClick={() => onNavigate('inventory')}>
              Lihat Semua <ArrowRight size={13} />
            </button>
          </div>
          {summary.categories.map((cat) => {
            const total = Math.max(1, cat.sku_count);
            return (
              <div className="cat-row" key={cat.category}>
                <div className="cat-row-head">
                  <span>{cat.category}</span>
                  <span style={{ color: '#64748b', fontWeight: 500 }}>
                    {cat.critical_count} kritis · {cat.reorder_count} reorder · {cat.safe_count} aman · {cat.overstock_count} overstock
                  </span>
                </div>
                <div className="stacked-bar">
                  <div style={{ width: `${(cat.critical_count / total) * 100}%`, background: '#ef4444' }} />
                  <div style={{ width: `${(cat.reorder_count / total) * 100}%`, background: '#f59e0b' }} />
                  <div style={{ width: `${(cat.safe_count / total) * 100}%`, background: '#10b981' }} />
                  <div style={{ width: `${(cat.overstock_count / total) * 100}%`, background: '#0284c7' }} />
                </div>
              </div>
            );
          })}
          <div style={{ display: 'flex', gap: 12, marginTop: 12, fontSize: '0.74rem', color: '#64748b', flexWrap: 'wrap' }}>
            <span><b style={{ color: '#ef4444' }}>■</b> Kritis</span>
            <span><b style={{ color: '#f59e0b' }}>■</b> Reorder</span>
            <span><b style={{ color: '#10b981' }}>■</b> Aman</span>
            <span><b style={{ color: '#0284c7' }}>■</b> Overstock</span>
          </div>
        </div>

        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="card-header" style={{ marginBottom: 0 }}>
            <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <Sliders size={16} /> Simulasi Cepat What-If
            </h2>
            <button
              className="btn btn-sm btn-emerald"
              onClick={() => onAskAI('Audit seluruh stok kritis sekarang dan rekomendasikan prioritas PO')}
            >
              <Bot size={14} /> Audit dengan AI
            </button>
          </div>
          <div style={{ fontSize: '0.8rem', color: '#64748b' }}>
            Uji ketahanan stok jika terjadi lonjakan permintaan atau keterlambatan supplier secara deterministik.
          </div>
          <label style={{ fontSize: '0.8rem', fontWeight: 600 }}>
            Perubahan Demand Harian: <span className="mono">{demandPct >= 0 ? `+${demandPct}` : demandPct}%</span>
            <input
              type="range"
              min={-30}
              max={100}
              step={5}
              value={demandPct}
              onChange={(e) => setDemandPct(Number(e.target.value))}
              style={{ width: '100%', accentColor: '#10b981', marginTop: 4 }}
            />
          </label>
          <label style={{ fontSize: '0.8rem', fontWeight: 600 }}>
            Delay Lead Time Supplier: <span className="mono">+{leadDelta} hari</span>
            <input
              type="range"
              min={0}
              max={7}
              step={1}
              value={leadDelta}
              onChange={(e) => setLeadDelta(Number(e.target.value))}
              style={{ width: '100%', accentColor: '#0f2f3a', marginTop: 4 }}
            />
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-primary btn-sm" onClick={runQuickSim} disabled={simLoading}>
              {simLoading ? 'Menghitung...' : 'Jalankan Simulasi'}
            </button>
            <button
              className="btn btn-sm"
              onClick={() => onAskAI(`Bagaimana jika demand naik ${demandPct}% dan supplier telat ${leadDelta} hari?`)}
            >
              Analisis Mendalam di AI
            </button>
          </div>
          {simResult && (
            <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 10, fontSize: '0.8rem' }}>
              <div><strong>SKU Baru Jatuh ke Zona Risiko:</strong> <span style={{ color: simResult.newly_at_risk_count > 0 ? '#be123c' : '#059669', fontWeight: 700 }}>{simResult.newly_at_risk_count} SKU</span> (total {simResult.total_at_risk_after_sim} berisiko)</div>
              <div style={{ marginTop: 3 }}><strong>Tambahan Modal EOQ:</strong> {formatRp(simResult.extra_budget_impact)}</div>
            </div>
          )}
        </div>
      </div>

      {/* Urgent SKUs Table */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Prioritas Restok Mendesak (Berdasarkan Urgency Score)</h2>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn btn-sm btn-emerald"
              onClick={() => onDraftPO(summary.urgent_items.slice(0, 5).map((i) => i.sku))}
              disabled={!summary.urgent_items.length}
            >
              <PackagePlus size={14} /> Draft PO 5 Teratas
            </button>
            <button
              className="btn btn-sm btn-primary"
              onClick={() => onAskAI('Buatkan draft PO untuk 5 SKU paling kritis saat ini')}
            >
              <Bot size={14} /> Minta AI Proses
            </button>
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>SKU</th>
                <th>Produk</th>
                <th>Kategori</th>
                <th title="Perbandingan stok saat ini terhadap Reorder Point (batas pesan ulang)">
                  Stok vs ROP<span className="th-sub">Batas Pesan</span>
                </th>
                <th title="Days of Supply — perkiraan berapa hari stok bertahan">
                  Sisa Hari
                </th>
                <th title="Economic Order Quantity — jumlah pesan paling ekonomis">
                  EOQ<span className="th-sub">Jml Pesan</span>
                </th>
                <th>Status</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {summary.urgent_items.map((p) => {
                const ratio = Math.min(100, Math.round((p.current_stock / Math.max(1, p.rop)) * 100));
                const color = p.status === 'CRITICAL' || p.status === 'OUT_OF_STOCK' ? '#ef4444' : '#f59e0b';
                return (
                  <tr key={p.sku}>
                    <td className="mono" style={{ fontWeight: 600 }}>{p.sku}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{p.name}</div>
                      <div style={{ fontSize: '0.72rem', color: '#64748b' }}>{p.supplier_name}</div>
                    </td>
                    <td>{p.category}</td>
                    <td>
                      <div className="progress-track">
                        <div className="progress-fill" style={{ width: `${ratio}%`, background: color }} />
                      </div>
                      <span className="mono">{p.current_stock}/{p.rop}</span>
                    </td>
                    <td className="mono">{p.days_of_supply} hr</td>
                    <td className="mono">{p.eoq} {p.unit}</td>
                    <td><span className={`badge ${p.status}`}>{statusLabel(p.status)}</span></td>
                    <td>
                      <button className="btn btn-sm" onClick={() => onAskAI(`Hitung detail Safety Stock, ROP, dan EOQ untuk ${p.sku}`)}>
                        Detail AI
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
