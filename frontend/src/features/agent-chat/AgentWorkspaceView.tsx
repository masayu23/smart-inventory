import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Check,
  Loader2,
  Plus,
  Send,
  ShieldCheck,
  Sparkles,
  User,
  Wrench,
  X,
} from 'lucide-react';
import type {
  ChatMessage,
  ChatSession,
  LiveAgentStep,
  PurchaseOrder,
  RichBlock,
} from '../../types';
import { formatRp, statusLabel } from '../../lib/api';

interface Props {
  sessionId: string;
  sessions: ChatSession[];
  messages: ChatMessage[];
  purchaseOrders: PurchaseOrder[];
  liveSteps: LiveAgentStep[];
  sending: boolean;
  onSendMessage: (prompt: string) => Promise<void>;
  onSelectSession: (sid: string) => void;
  onNewSession: () => void;
  onDecidePO: (poId: string, decision: 'APPROVED' | 'REJECTED', note?: string) => Promise<void>;
}

const STARTER_PROMPTS = [
  'Audit seluruh stok kritis sekarang',
  'Audit stok kritis Sembako dan buatkan draft PO untuk 2 item teratas',
  'Bagaimana jika demand naik 30% dan supplier telat 2 hari?',
  'Bandingkan semua supplier dan risiko lead time-nya',
  'Analisis kesehatan stok per kategori dan overstock',
];

function stripLatexDisplay(text: string): string {
  return text
    .replace(/\$\$[\s\S]*?\$\$/g, '')
    .replace(/\\\[[\s\S]*?\\\]/g, '')
    .replace(/\$([^$\n]+)\$/g, '$1')
    .replace(/\\\(([^)]+)\\\)/g, '$1')
    .replace(/\\times/g, '×')
    .replace(/\\cdot/g, '×')
    .replace(/\\approx/g, '≈')
    .replace(/\\lceil|\\rceil|\\lfloor|\\rfloor/g, '');
}

function renderMarkdownLite(text: string) {
  const lines = stripLatexDisplay(text).split('\n');
  return lines.map((line, i) => {
    if (!line.trim()) return null;
    if (line.startsWith('### ')) {
      return <h3 key={i}>{line.slice(4)}</h3>;
    }
    const html = line
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/^\s*[*-]\s+/, '• ')
      .replace(/^#{1,2}\s+(.*)$/, '<strong>$1</strong>')
      .replace(/^_(.+)_$/, '<em>$1</em>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\[([^\]]+)\]\((\/api\/export\?type=[a-z]+)\)/g, '<a href="$2" download>$1</a>');
    return <p key={i} dangerouslySetInnerHTML={{ __html: html }} />;
  });
}

export default function AgentWorkspaceView({
  sessionId,
  sessions,
  messages,
  purchaseOrders,
  liveSteps,
  sending,
  onSendMessage,
  onSelectSession,
  onNewSession,
  onDecidePO,
}: Props) {
  const [input, setInput] = useState('');
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, liveSteps]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || sending) return;
    const text = input.trim();
    setInput('');
    await onSendMessage(text);
  };

  const handlePODecision = async (poId: string, decision: 'APPROVED' | 'REJECTED') => {
    setDecidingId(poId);
    try {
      await onDecidePO(poId, decision, `${decision === 'APPROVED' ? 'Disetujui' : 'Ditolak'} langsung dari AI Agent Workspace`);
    } finally {
      setDecidingId(null);
    }
  };

  const getLatestPO = (poSnapshot: PurchaseOrder): PurchaseOrder =>
    purchaseOrders.find((p) => p.id === poSnapshot.id) || poSnapshot;

  const renderBlock = (block: RichBlock, idx: number) => {
    if (block.type === 'kpi_strip' && block.items) {
      return (
        <div className="mini-kpi-strip" key={idx}>
          {block.items.map((item, k) => (
            <div key={k} className={`mini-kpi ${item.tone || ''}`}>
              <div className="lbl">{item.label}</div>
              <div className="val">{item.value}</div>
            </div>
          ))}
        </div>
      );
    }

    if (block.type === 'product_table' && block.rows) {
      return (
        <div className="rich-block" key={idx}>
          <div className="rich-block-title">{block.title}</div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>Produk</th>
                  <th title="Stok saat ini dibandingkan Reorder Point (batas pesan ulang)">
                    Stok/ROP<span className="th-sub">Batas Pesan</span>
                  </th>
                  <th title="Days of Supply — perkiraan sisa hari stok bertahan">
                    Sisa Hari
                  </th>
                  <th title="Economic Order Quantity — jumlah pemesanan paling ekonomis">
                    EOQ<span className="th-sub">Jml Pesan</span>
                  </th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {block.rows.map((r: any) => {
                  const pct = Math.min(100, Math.round((r.current_stock / Math.max(1, r.rop)) * 100));
                  const clr = r.status === 'CRITICAL' || r.status === 'OUT_OF_STOCK' ? '#ef4444' : r.status === 'REORDER' ? '#f59e0b' : '#10b981';
                  return (
                    <tr key={r.sku}>
                      <td className="mono" style={{ fontWeight: 600 }}>{r.sku}</td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{r.name}</div>
                        <div style={{ fontSize: '0.7rem', color: '#64748b' }}>{r.category}</div>
                      </td>
                      <td>
                        <div className="progress-track" style={{ width: 54, height: 6 }}>
                          <div className="progress-fill" style={{ width: `${pct}%`, background: clr }} />
                        </div>
                        <span className="mono">{r.current_stock}/{r.rop}</span>
                      </td>
                      <td className="mono">{r.days_of_supply} hr</td>
                      <td className="mono">{r.eoq}</td>
                      <td><span className={`badge ${r.status}`}>{statusLabel(r.status)}</span></td>
                      <td>
                        <button className="btn btn-sm" onClick={() => onSendMessage(`Buatkan draft PO untuk ${r.sku}`)} disabled={sending}>
                          PO
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      );
    }

    if (block.type === 'formula_cards' && block.cards) {
      return (
        <div className="rich-block" key={idx}>
          <div className="rich-block-title">{block.title}</div>
          <div className="formula-grid">
            {block.cards.map((c: any) => (
              <div className="formula-card" key={c.sku}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <div style={{ fontWeight: 700, fontSize: '0.82rem' }}>{c.name}</div>
                  <span className={`badge ${c.status}`}>{statusLabel(c.status)}</span>
                </div>
                <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: 2 }}>
                  <span className="mono">{c.sku}</span> · Stok: <b>{c.current_stock}</b> · Demand: <b>{c.avg_daily_demand}/hr</b> · Lead Time: <b>{c.lead_time_days} hr</b>
                </div>
                <div className="formula-line">SS (Stok Pengaman) = {c.formulas.safety_stock}</div>
                <div className="formula-line">ROP (Titik Pesan Ulang) = {c.formulas.rop}</div>
                <div className="formula-line">EOQ (Jml Pesan Ekonomis) = {c.formulas.eoq}</div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
                  <span style={{ fontSize: '0.72rem', color: '#0f2f3a', fontWeight: 600 }}>
                    Saran Pesan (EOQ): {c.eoq} {c.unit} · {formatRp(c.eoq * c.unit_cost)}
                  </span>
                  <button className="btn btn-sm btn-emerald" onClick={() => onSendMessage(`Buatkan draft PO untuk ${c.sku}`)} disabled={sending}>
                    Draft PO
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      );
    }

    if (block.type === 'simulation_table' && block.rows) {
      return (
        <div className="rich-block" key={idx}>
          <div className="rich-block-title">{block.title}</div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>Produk</th>
                  <th>Stok</th>
                  <th title="Reorder Point — batas stok untuk mulai pesan ulang">
                    ROP (Awal → Sim)<span className="th-sub">Titik Pesan Ulang</span>
                  </th>
                  <th title="Economic Order Quantity — jumlah pesan paling ekonomis">
                    EOQ (Awal → Sim)<span className="th-sub">Jml Pesan Ekonomis</span>
                  </th>
                  <th>Status Simulasi</th>
                </tr>
              </thead>
              <tbody>
                {block.rows.map((r: any) => (
                  <tr key={r.sku}>
                    <td className="mono" style={{ fontWeight: 600 }}>{r.sku}</td>
                    <td>{r.name}</td>
                    <td className="mono">{r.current_stock}</td>
                    <td className="mono">{r.base_rop} → <b>{r.sim_rop}</b></td>
                    <td className="mono">{r.base_eoq} → <b>{r.sim_eoq}</b></td>
                    <td>
                      <span className={`badge ${r.sim_status}`}>{statusLabel(r.sim_status)}</span>
                      {r.newly_at_risk && <span className="pill amber" style={{ marginLeft: 4 }}>Baru!</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    }

    if (block.type === 'po_cards' && block.orders) {
      return (
        <div className="rich-block" key={idx}>
          <div className="rich-block-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <ShieldCheck size={14} color="#10b981" /> {block.title}
          </div>
          {block.orders.map((snap) => {
            const po = getLatestPO(snap);
            return (
              <div key={po.id} className={`inline-po-card ${po.status}`}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <span className="mono" style={{ fontWeight: 800, color: '#0f2f3a' }}>{po.id}</span>
                    <span style={{ marginLeft: 8, fontSize: '0.82rem', fontWeight: 600 }}>{po.supplier_name}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <strong style={{ fontSize: '0.86rem' }}>{formatRp(po.total_amount)}</strong>
                    <span className={`badge ${po.status}`}>{po.status}</span>
                  </div>
                </div>
                <div style={{ marginTop: 6, fontSize: '0.76rem', color: '#475569' }}>
                  {po.items.map((it) => (
                    <span key={it.sku} style={{ marginRight: 12 }}>
                      <code className="mono">{it.sku}</code> {it.product_name} (<b>+{it.quantity}</b>)
                    </span>
                  ))}
                </div>
                {po.status === 'PENDING' ? (
                  <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                    <button
                      className="btn btn-sm btn-emerald"
                      disabled={decidingId === po.id}
                      onClick={() => handlePODecision(po.id, 'APPROVED')}
                    >
                      <Check size={13} /> Approve & Tambah Stok
                    </button>
                    <button
                      className="btn btn-sm btn-danger"
                      disabled={decidingId === po.id}
                      onClick={() => handlePODecision(po.id, 'REJECTED')}
                    >
                      <X size={13} /> Reject
                    </button>
                  </div>
                ) : (
                  <div style={{ marginTop: 6, fontSize: '0.73rem', color: po.status === 'APPROVED' ? '#059669' : '#be123c', fontWeight: 600 }}>
                    {po.status === 'APPROVED' ? '✓ Disetujui — stok database sudah diperbarui.' : '✕ Ditolak — stok tidak diubah.'}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      );
    }

    if (block.type === 'supplier_table' && block.suppliers) {
      return (
        <div className="rich-block" key={idx}>
          <div className="rich-block-title">{block.title}</div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Supplier</th>
                  <th>Fokus</th>
                  <th>Lead Time</th>
                  <th>Reliabilitas</th>
                  <th>SKU Berisiko</th>
                </tr>
              </thead>
              <tbody>
                {block.suppliers.map((s: any) => (
                  <tr key={s.id}>
                    <td><b>{s.name}</b> <span style={{ color: '#64748b', fontSize: '0.72rem' }}>({s.city})</span></td>
                    <td>{s.category_focus}</td>
                    <td className="mono">{s.lead_time_days} hari</td>
                    <td className="mono">{(s.reliability_score * 100).toFixed(0)}%</td>
                    <td>
                      <span className={`badge ${s.at_risk_count >= 5 ? 'CRITICAL' : s.at_risk_count > 0 ? 'REORDER' : 'SAFE'}`}>
                        {s.at_risk_count} / {s.sku_count} SKU
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    }

    if (block.type === 'category_bars' && block.categories) {
      return (
        <div className="rich-block" key={idx}>
          <div className="rich-block-title">{block.title}</div>
          {block.categories.map((cat) => {
            const total = Math.max(1, cat.sku_count);
            return (
              <div className="cat-row" key={cat.category} style={{ padding: '5px 0' }}>
                <div className="cat-row-head" style={{ fontSize: '0.76rem' }}>
                  <span>{cat.category}</span>
                  <span style={{ color: '#64748b' }}>
                    {cat.critical_count} kritis · {cat.reorder_count} reorder · Sisa ~{cat.avg_days_of_supply} hr
                  </span>
                </div>
                <div className="stacked-bar" style={{ height: 8 }}>
                  <div style={{ width: `${(cat.critical_count / total) * 100}%`, background: '#ef4444' }} />
                  <div style={{ width: `${(cat.reorder_count / total) * 100}%`, background: '#f59e0b' }} />
                  <div style={{ width: `${(cat.safe_count / total) * 100}%`, background: '#10b981' }} />
                  <div style={{ width: `${(cat.overstock_count / total) * 100}%`, background: '#0284c7' }} />
                </div>
              </div>
            );
          })}
        </div>
      );
    }

    return null;
  };

  return (
    <div className="agent-workspace">
      <div className="chat-pane">
        {/* Workspace Header */}
        <div className="chat-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <select
              className="select"
              style={{ padding: '5px 9px', fontSize: '0.78rem', maxWidth: 260 }}
              value={sessionId}
              onChange={(e) => onSelectSession(e.target.value)}
            >
              {sessions.length === 0 && <option value={sessionId}>Sesi Baru</option>}
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>{s.title}</option>
              ))}
            </select>
            <button className="btn btn-sm" onClick={onNewSession}>
              <Plus size={13} /> Sesi Baru
            </button>
          </div>
        </div>

        {/* Messages */}
        <div className="chat-messages">
          {messages.length === 0 && (
            <div style={{ margin: 'auto', maxWidth: 580, textAlign: 'center', padding: 18 }}>
              <div style={{ width: 52, height: 52, borderRadius: 14, background: 'linear-gradient(135deg,#0f2f3a,#10b981)', color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
                <Sparkles size={26} />
              </div>
              <h2 style={{ margin: '0 0 6px', fontSize: '1.15rem', color: '#0f2f3a' }}>
                Smart Inventory Management Agent
              </h2>
              <p style={{ margin: '0 0 16px', fontSize: '0.85rem', color: '#64748b', lineHeight: 1.55 }}>
                Tanyakan kondisi stok, analisis kebutuhan pemesanan, jalankan simulasi permintaan, atau buat <b>Draft Purchase Order</b> yang siap Anda setujui.
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
                {STARTER_PROMPTS.map((p) => (
                  <button key={p} className="chip-btn" onClick={() => onSendMessage(p)}>
                    {p}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m) => (
            <div key={m.id} className={`msg-row ${m.role}`}>
              {m.role === 'assistant' && (
                <div className="avatar"><Bot size={17} /></div>
              )}
              <div className="msg-bubble">
                {m.role === 'assistant' && m.metadata?.tools_used && m.metadata.tools_used.length > 0 && (
                  <div className="msg-meta">
                    {m.metadata.tools_used.map((t, i) => (
                      <span key={i} className="pill primary">
                        <Wrench size={10} /> {t.tool} ({t.duration_ms}ms)
                      </span>
                    ))}
                  </div>
                )}

                <div className="md-text">{renderMarkdownLite(m.content)}</div>

                {m.metadata?.blocks?.map((b, idx) => renderBlock(b, idx))}

                {m.metadata?.follow_ups && m.metadata.follow_ups.length > 0 && (
                  <div className="follow-up-row">
                    {m.metadata.follow_ups.map((fu, i) => (
                      <button
                        key={i}
                        className="chip-btn"
                        disabled={sending}
                        onClick={() => onSendMessage(fu.prompt)}
                      >
                        ↳ {fu.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {m.role === 'user' && (
                <div className="avatar user-av"><User size={16} /></div>
              )}
            </div>
          ))}

          {sending && (
            <div className="msg-row assistant">
              <div className="avatar"><Loader2 size={17} className="spin" /></div>
              <div className="live-steps-box" style={{ flex: 1 }}>
                <div className="live-step-row">
                  <Loader2 size={14} className="spin" />
                  <span style={{ fontWeight: 600 }}>Memproses permintaan Anda</span>
                </div>
              </div>
            </div>
          )}

          <div ref={endRef} />
        </div>

        {/* Input */}
        <form className="chat-input-area" onSubmit={handleSubmit}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {['Cek stok kritis', 'Simulasi demand +35%', 'Status PO pending', 'Cek supplier berisiko'].map((q) => (
              <button
                type="button"
                key={q}
                className="chip-btn"
                style={{ fontSize: '0.7rem', padding: '3px 8px' }}
                disabled={sending}
                onClick={() => onSendMessage(q)}
              >
                {q}
              </button>
            ))}
          </div>
          <div className="chat-input-row">
            <input
              className="input"
              placeholder='Contoh: "Audit stok kritis Sembako lalu buatkan draft PO untuk 3 item teratas"'
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={sending}
            />
            <button type="submit" className="btn btn-primary" disabled={sending || !input.trim()}>
              <Send size={15} /> Kirim
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
