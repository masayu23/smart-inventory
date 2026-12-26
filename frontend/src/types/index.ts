export type StockStatus = 'OUT_OF_STOCK' | 'CRITICAL' | 'REORDER' | 'SAFE' | 'OVERSTOCK';

export interface Product {
  sku: string;
  name: string;
  category: string;
  unit: string;
  supplier_id: string;
  supplier_name: string;
  supplier_city: string;
  reliability_score: number;
  unit_cost: number;
  selling_price: number;
  current_stock: number;
  avg_daily_demand: number;
  demand_std_dev: number;
  lead_time_days: number;
  service_level: number;
  ordering_cost: number;
  holding_cost_rate: number;
  safety_stock: number;
  rop: number;
  eoq: number;
  days_of_supply: number;
  stock_value: number;
  recommended_order_qty: number;
  recommended_order_basis?: string;
  deficit_to_rop: number;
  status: StockStatus;
  urgency_score: number;
  estimated_po_cost?: number;
}

export interface Supplier {
  id: string;
  name: string;
  category_focus: string;
  lead_time_days: number;
  reliability_score: number;
  phone: string;
  email: string;
  city: string;
  sku_count?: number;
  at_risk_count?: number;
  total_stock_value?: number;
}

export interface ProductInput {
  sku?: string;
  name: string;
  category: string;
  unit: string;
  supplier_id: string;
  unit_cost: number;
  selling_price?: number;
  current_stock: number;
  avg_daily_demand: number;
  demand_std_dev?: number;
  lead_time_days?: number;
  service_level?: number;
  ordering_cost?: number;
  holding_cost_rate?: number;
}

export interface CategoryHealth {
  category: string;
  sku_count: number;
  critical_count: number;
  reorder_count: number;
  overstock_count: number;
  safe_count: number;
  stock_value: number;
  avg_days_of_supply: number;
}

export interface DashboardSummary {
  total_skus: number;
  total_units: number;
  total_stock_value: number;
  estimated_restock_budget: number;
  status_counts: Record<StockStatus, number>;
  pending_po_count: number;
  pending_po_amount: number;
  approved_po_count: number;
  approved_po_amount: number;
  trace_count: number;
  health_score: number;
  categories: CategoryHealth[];
  urgent_items: Product[];
}

export interface PurchaseOrderItem {
  id: number;
  po_id: string;
  sku: string;
  product_name: string;
  quantity: number;
  unit_cost: number;
  subtotal: number;
  rop_snapshot: number;
  eoq_snapshot: number;
}

export interface PurchaseOrder {
  id: string;
  supplier_id: string;
  supplier_name: string;
  supplier_city?: string;
  lead_time_days?: number;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  total_amount: number;
  notes: string;
  created_by: string;
  created_at: string;
  decided_at: string | null;
  decision_note: string | null;
  items: PurchaseOrderItem[];
}

export interface ExecutionTrace {
  id: string;
  session_id: string;
  turn_id: string;
  step_index: number;
  event_type: string;
  tool_name: string | null;
  model_used: string | null;
  input: unknown;
  output: unknown;
  duration_ms: number;
  status: string;
  created_at: string;
}

export interface ChatSession {
  id: string;
  title: string;
  message_count?: number;
  updated_at: string;
  context?: {
    lastSkus?: string[];
    lastCategory?: string;
    lastPOIds?: string[];
  };
}

export interface RichBlock {
  type: 'kpi_strip' | 'product_table' | 'formula_cards' | 'simulation_table' | 'po_cards' | 'supplier_table' | 'category_bars';
  title?: string;
  items?: Array<{ label: string; value: string; tone?: string }>;
  rows?: any[];
  cards?: any[];
  orders?: PurchaseOrder[];
  suppliers?: any[];
  categories?: CategoryHealth[];
}

export interface FollowUpChip {
  label: string;
  prompt: string;
}

export interface ChatMessage {
  id: string;
  session_id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
  metadata?: {
    turn_id?: string;
    model_used?: string;
    fallback_reason?: string | null;
    tools_used?: Array<{ tool: string; duration_ms: number }>;
    plan_notes?: string[];
    duration_ms?: number;
    blocks?: RichBlock[];
    follow_ups?: FollowUpChip[];
  };
}

export interface HealthInfo {
  ok: boolean;
  service: string;
  runtime: string;
  has_gemini_key: boolean;
  fallback_chain: string[];
}

export interface LiveAgentStep {
  id: string;
  label: string;
  tool?: string;
  detail?: string;
  status: 'running' | 'done' | 'fallback';
  duration_ms?: number;
}
