import type {
  ChatMessage,
  ChatSession,
  DashboardSummary,
  ExecutionTrace,
  HealthInfo,
  Product,
  ProductInput,
  PurchaseOrder,
  Supplier,
} from '../types';

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as any).error || `HTTP ${res.status}`);
  }
  return data as T;
}

export const api = {
  health: () => requestJson<HealthInfo>('/api/health'),
  setGeminiKey: (apiKey: string) =>
    requestJson<{ ok: boolean; has_gemini_key: boolean; fallback_chain: string[] }>('/api/config/gemini', {
      method: 'POST',
      body: JSON.stringify({ apiKey }),
    }),
  dashboard: () => requestJson<DashboardSummary>('/api/dashboard'),
  products: (params: { category?: string; status?: string; search?: string; sortBy?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.category) qs.set('category', params.category);
    if (params.status) qs.set('status', params.status);
    if (params.search) qs.set('search', params.search);
    if (params.sortBy) qs.set('sortBy', params.sortBy);
    return requestJson<{ total: number; items: Product[] }>(`/api/products?${qs.toString()}`);
  },
  suppliers: () => requestJson<{ suppliers: Supplier[] }>('/api/suppliers'),
  createProduct: (payload: ProductInput) =>
    requestJson<{ ok: boolean; product: Product }>('/api/products', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateProduct: (sku: string, payload: Partial<ProductInput>) =>
    requestJson<{ ok: boolean; product: Product }>(`/api/products/${encodeURIComponent(sku)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteProduct: (sku: string) =>
    requestJson<{ ok: boolean; deleted_sku: string; deleted_name: string }>(
      `/api/products/${encodeURIComponent(sku)}`,
      { method: 'DELETE' }
    ),
  simulate: (payload: {
    demand_change_pct: number;
    lead_time_delta_days: number;
    service_level?: number | null;
    category?: string;
    sku?: string | null;
  }) =>
    requestJson<any>('/api/simulate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  purchaseOrders: () => requestJson<{ orders: PurchaseOrder[] }>('/api/purchase-orders'),
  draftPO: (payload: { skus?: string[]; category?: string; max_items?: number; notes?: string }) =>
    requestJson<{ created_count: number; total_amount: number; created_pos: PurchaseOrder[] }>('/api/purchase-orders/draft', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  decidePO: (poId: string, decision: 'APPROVED' | 'REJECTED', note = '') =>
    requestJson<{ po: PurchaseOrder; stock_changes: any[] }>(`/api/purchase-orders/${encodeURIComponent(poId)}/decide`, {
      method: 'POST',
      body: JSON.stringify({ decision, note }),
    }),
  traces: (sessionId?: string, limit = 80) => {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (sessionId) qs.set('sessionId', sessionId);
    return requestJson<{ traces: ExecutionTrace[] }>(`/api/traces?${qs.toString()}`);
  },
  sessions: () => requestJson<{ sessions: ChatSession[] }>('/api/agent/sessions'),
  sessionMessages: (sessionId: string) =>
    requestJson<{ session: ChatSession; messages: ChatMessage[] }>(
      `/api/agent/sessions/${encodeURIComponent(sessionId)}/messages`
    ),
  resetDemo: () => requestJson<{ ok: boolean }>('/api/seed/reset', { method: 'POST' }),

  async streamAgentChat(
    payload: { sessionId?: string; message: string; forceLocal?: boolean },
    onEvent: (event: string, data: any) => void
  ): Promise<void> {
    const res = await fetch('/api/agent/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok || !res.body) {
      throw new Error(`Gagal terhubung ke Agent stream (HTTP ${res.status})`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split('\n\n');
      buffer = parts.pop() || '';
      for (const part of parts) {
        const lines = part.split('\n');
        let event = 'message';
        let dataLine = '';
        for (const line of lines) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          if (line.startsWith('data:')) dataLine += line.slice(5).trim();
        }
        if (dataLine) {
          try {
            onEvent(event, JSON.parse(dataLine));
          } catch {
            // ignore malformed event chunk
          }
        }
      }
    }
  },
};

export function formatRp(num: number): string {
  return 'Rp ' + Math.round(Number(num) || 0).toLocaleString('id-ID');
}

export function statusLabel(status: string): string {
  switch (status) {
    case 'OUT_OF_STOCK':
      return 'Habis';
    case 'CRITICAL':
      return 'Kritis';
    case 'REORDER':
      return 'Reorder';
    case 'OVERSTOCK':
      return 'Overstock';
    case 'SAFE':
      return 'Aman';
    default:
      return status;
  }
}
