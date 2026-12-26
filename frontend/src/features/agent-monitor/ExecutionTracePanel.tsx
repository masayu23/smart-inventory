import React, { useState } from 'react';
import { Activity, ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import type { ExecutionTrace } from '../../types';

interface Props {
  traces: ExecutionTrace[];
  onRefresh: () => void;
}

export default function ExecutionTracePanel({ traces, onRefresh }: Props) {
  const [expanded, setExpanded] = useState<string | null>(null);

  return (
    <aside className="trace-pane">
      <div className="chat-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, fontSize: '0.88rem', color: '#0f2f3a' }}>
          <Activity size={16} color="#10b981" />
          Execution Trace ({traces.length})
        </div>
        <button className="btn btn-sm" onClick={onRefresh} title="Muat ulang trace">
          <RefreshCw size={13} />
        </button>
      </div>
      <div className="trace-list">
        {traces.length === 0 && (
          <div style={{ fontSize: '0.8rem', color: '#64748b', textAlign: 'center', padding: 20 }}>
            Belum ada trace eksekusi. Kirim pertanyaan ke AI Agent untuk melihat langkah perencanaan dan pemanggilan tool secara live.
          </div>
        )}
        {traces.map((t) => {
          const isOpen = expanded === t.id;
          const timeStr = new Date(t.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
          return (
            <div
              key={t.id}
              className={`trace-item ${t.status === 'fallback' ? 'fallback' : ''} ${t.event_type === 'human_approval' ? 'human_approval' : ''}`}
            >
              <div
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', gap: 6 }}
                onClick={() => setExpanded(isOpen ? null : t.id)}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 700, color: '#0f2f3a' }}>
                  {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  <span className="mono">{t.tool_name || t.event_type}</span>
                </div>
                <span className="mono" style={{ fontSize: '0.68rem', color: '#64748b' }}>
                  {t.duration_ms}ms
                </span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 4, fontSize: '0.68rem', color: '#64748b' }}>
                <span className="pill">{t.event_type}</span>
                {t.model_used && <span className={`pill ${t.status === 'fallback' ? 'amber' : 'primary'}`}>{t.model_used}</span>}
                <span>{timeStr}</span>
              </div>
              {isOpen && (
                <>
                  {t.input !== null && t.input !== undefined && (
                    <div className="trace-json">
                      <b>IN:</b> {JSON.stringify(t.input, null, 2)}
                    </div>
                  )}
                  {t.output !== null && t.output !== undefined && (
                    <div className="trace-json">
                      <b>OUT:</b> {JSON.stringify(t.output, null, 2)}
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
