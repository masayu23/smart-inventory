import React, { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  Boxes,
  ClipboardCheck,
  LayoutDashboard,
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  ChatMessage,
  ChatSession,
  DashboardSummary,
  LiveAgentStep,
  Product,
  ProductInput,
  PurchaseOrder,
  Supplier,
} from '../types';
import DashboardView from '../features/dashboard/DashboardView';
import InventoryView from '../features/inventory/InventoryView';
import AgentWorkspaceView from '../features/agent-chat/AgentWorkspaceView';
import ProcurementView from '../features/procurement/ProcurementView';

type Tab = 'dashboard' | 'inventory' | 'agent' | 'po';

const TAB_META: Record<Tab, { title: string; sub: string }> = {
  dashboard: {
    title: 'Dashboard Inventori',
    sub: 'Pemantauan stok produk, skor kesehatan toko, dan simulasi risiko What-If',
  },
  inventory: {
    title: 'Data Produk Inventori',
    sub: 'Kelola tambah, edit, hapus produk dengan perhitungan otomatis Safety Stock, ROP, dan EOQ',
  },
  agent: {
    title: 'AI Agent Workspace',
    sub: 'Asisten cerdas untuk analisis inventori, simulasi stok, dan pembuatan Purchase Order',
  },
  po: {
    title: 'Draft PO & Approval',
    sub: 'Antrean persetujuan manusia sebelum mutasi stok masuk ke database',
  },
};

export default function App() {
  const [activeTab, setActiveTab] = useState<Tab>('agent');
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [sessionId, setSessionId] = useState<string>('SES-DEMO-01');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [liveSteps, setLiveSteps] = useState<LiveAgentStep[]>([]);
  const [sending, setSending] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);

  const showToast = (text: string, tone: 'ok' | 'error' = 'ok') => {
    setToast({ text, tone });
    setTimeout(() => setToast(null), 3500);
  };

  const refreshAll = useCallback(async () => {
    try {
      const [dash, prod, sup, po, ses] = await Promise.all([
        api.dashboard(),
        api.products({ sortBy: 'urgency' }),
        api.suppliers(),
        api.purchaseOrders(),
        api.sessions(),
      ]);
      setSummary(dash);
      setProducts(prod.items);
      setSuppliers(sup.suppliers);
      setOrders(po.orders);
      setSessions(ses.sessions);
    } catch (err: any) {
      showToast(err.message || 'Gagal memuat data backend', 'error');
    }
  }, []);

  const loadSession = useCallback(async (sid: string) => {
    setSessionId(sid);
    try {
      const data = await api.sessionMessages(sid);
      setMessages(data.messages);
    } catch {
      setMessages([]);
    }
  }, []);

  useEffect(() => {
    refreshAll();
    loadSession('SES-DEMO-01');
  }, [refreshAll, loadSession]);

  const sendAgentMessage = async (prompt: string) => {
    setActiveTab('agent');
    const tempUser: ChatMessage = {
      id: `tmp-${Date.now()}`,
      session_id: sessionId,
      role: 'user',
      content: prompt,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, tempUser]);
    setLiveSteps([{ id: 'init', label: 'Menyiapkan analisis inventori', status: 'running' }]);
    setSending(true);

    try {
      await api.streamAgentChat({ sessionId, message: prompt }, (event, data) => {
        if (event === 'start') {
          setSessionId(data.session_id);
          setLiveSteps([
            {
              id: 'start',
              label: 'Memproses permintaan Anda',
              status: 'done',
            },
          ]);
        } else if (event === 'plan') {
          setLiveSteps((prev) => [
            ...prev,
            {
              id: 'plan',
              label: 'Menyusun langkah analisis',
              detail: data.steps ? `${data.steps.length} langkah dijalankan` : data.summary,
              status: 'done',
            },
          ]);
        } else if (event === 'tool_start') {
          setLiveSteps((prev) => [
            ...prev,
            {
              id: `tool-${data.step_index}`,
              label: `Menjalankan ${data.tool}`,
              detail: data.reason || '',
              status: 'running',
            },
          ]);
        } else if (event === 'tool_result') {
          setLiveSteps((prev) =>
            prev.map((st) =>
              st.id === `tool-${data.step_index}`
                ? { ...st, status: 'done', duration_ms: data.duration_ms }
                : st
            )
          );
        } else if (event === 'done') {
          setMessages((prev) => [
            ...prev.filter((m) => m.id !== tempUser.id),
            { ...tempUser, id: `u-${Date.now()}` },
            data.message,
          ]);
        } else if (event === 'error') {
          showToast(data.message || 'Agent gagal memproses permintaan', 'error');
        }
      });
      await refreshAll();
    } catch (err: any) {
      showToast(err.message || 'Gagal mengirim pesan ke Agent', 'error');
    } finally {
      setSending(false);
      setLiveSteps([]);
    }
  };

  const handleDraftPO = async (skus: string[]) => {
    try {
      const res = await api.draftPO({ skus, notes: 'Draft PO dibuat dari tampilan UI' });
      showToast(`${res.created_count} Draft PO berhasil dibuat (menunggu Approval).`);
      await refreshAll();
      setActiveTab('po');
    } catch (err: any) {
      showToast(err.message || 'Gagal membuat Draft PO', 'error');
    }
  };

  const handleDecidePO = async (poId: string, decision: 'APPROVED' | 'REJECTED', note = '') => {
    try {
      const res = await api.decidePO(poId, decision, note);
      if (decision === 'APPROVED') {
        showToast(`PO ${poId} APPROVED — ${res.stock_changes.length} SKU bertambah stoknya.`);
      } else {
        showToast(`PO ${poId} REJECTED — stok tidak berubah.`);
      }
      await refreshAll();
    } catch (err: any) {
      showToast(err.message || 'Gagal memproses PO', 'error');
    }
  };

  const handleCreateProduct = async (payload: ProductInput) => {
    const res = await api.createProduct(payload);
    showToast(`Produk "${res.product.name}" (${res.product.sku}) ditambahkan. SS=${res.product.safety_stock}, ROP=${res.product.rop}, EOQ=${res.product.eoq}.`);
    await refreshAll();
  };

  const handleUpdateProduct = async (sku: string, payload: Partial<ProductInput>) => {
    const res = await api.updateProduct(sku, payload);
    showToast(`Produk ${sku} diperbarui. SS=${res.product.safety_stock}, ROP=${res.product.rop}, EOQ=${res.product.eoq}.`);
    await refreshAll();
  };

  const handleDeleteProduct = async (sku: string) => {
    try {
      const res = await api.deleteProduct(sku);
      showToast(`Produk "${res.deleted_name}" (${res.deleted_sku}) berhasil dihapus.`);
      await refreshAll();
    } catch (err: any) {
      showToast(err.message || 'Gagal menghapus produk', 'error');
    }
  };

  const handleNewSession = () => {
    const newId = `SES-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    setSessionId(newId);
    setMessages([]);
  };

  const pendingCount = orders.filter((o) => o.status === 'PENDING').length;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand-box">
          <div className="brand-icon"><Bot size={20} color="#fff" /></div>
          <div>
            <div className="brand-title">Inventory Agent</div>
            <div className="brand-sub">{products.length} SKU Terkelola</div>
          </div>
        </div>

        <nav className="menu">
          <button className={activeTab === 'dashboard' ? 'active' : ''} onClick={() => setActiveTab('dashboard')}>
            <LayoutDashboard size={17} /> Dashboard
          </button>
          <button className={activeTab === 'inventory' ? 'active' : ''} onClick={() => setActiveTab('inventory')}>
            <Boxes size={17} /> Data Produk ({products.length} SKU)
          </button>
          <button className={activeTab === 'agent' ? 'active' : ''} onClick={() => setActiveTab('agent')}>
            <Bot size={17} /> AI Agent Workspace
          </button>
          <button className={activeTab === 'po' ? 'active' : ''} onClick={() => setActiveTab('po')}>
            <ClipboardCheck size={17} /> Draft PO & Approval
            {pendingCount > 0 && <span className="menu-badge">{pendingCount}</span>}
          </button>
        </nav>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div>
            <h1>{TAB_META[activeTab].title}</h1>
            <div className="topbar-sub">{TAB_META[activeTab].sub}</div>
          </div>
        </header>

        <main className="content">
          {activeTab === 'dashboard' && (
            <DashboardView
              summary={summary}
              onAskAI={sendAgentMessage}
              onDraftPO={handleDraftPO}
              onNavigate={setActiveTab}
            />
          )}
          {activeTab === 'inventory' && (
            <InventoryView
              products={products}
              suppliers={suppliers}
              onDraftPO={handleDraftPO}
              onAskAI={sendAgentMessage}
              onCreateProduct={handleCreateProduct}
              onUpdateProduct={handleUpdateProduct}
              onDeleteProduct={handleDeleteProduct}
            />
          )}
          {activeTab === 'agent' && (
            <AgentWorkspaceView
              sessionId={sessionId}
              sessions={sessions}
              messages={messages}
              purchaseOrders={orders}
              liveSteps={liveSteps}
              sending={sending}
              onSendMessage={sendAgentMessage}
              onSelectSession={loadSession}
              onNewSession={handleNewSession}
              onDecidePO={handleDecidePO}
            />
          )}
          {activeTab === 'po' && (
            <ProcurementView
              orders={orders}
              onDecidePO={handleDecidePO}
              onAskAI={sendAgentMessage}
            />
          )}
        </main>
      </div>

      {toast && <div className={`toast ${toast.tone}`}>{toast.text}</div>}
    </div>
  );
}
