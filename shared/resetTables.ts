/**
 * The scheduled reset (Settings → Backups): what is emptied and what stays.
 * Every table must be in exactly one list; tests/api-reset.mjs fails when a new table is in neither.
 */
export const RESET_WIPE = [
  "held_orders", "order_promotions", "order_lines", "payments", "order_reports", "order_requests", "orders",
  "box_moves", "client_moves", "subscriptions", "subscription_requests",
  "stock_moves", "batches", "purchase_lines", "purchases", "price_changes",
  "production_runs", "consignment_lines", "consignments", "return_lines", "returns",
  "expenses", "advances", "payslips", "payroll_runs", "sales_calls",
  "notifications", "business_days", "audit_log", "undo_steps",
  // the clients and everything that belongs to them
  "signup_requests", "client_prices", "recurring_orders", "client_sessions", "client_accounts", "clients",
] as const;

export const RESET_KEEP = [
  "roles", "permissions", "users", "sessions", "settings", "lookups", "fx_rates", "taxes",
  "categories", "products", "option_groups", "options", "option_group_links", "recipes", "price_lists", "price_list_items",
  "warehouses", "locations", "items", "suppliers", "employees", "assets", "recurring_expenses",
  "client_tiers", "subscription_plans", "discount_rules", "cash_boxes", "payment_methods",
  // staff phones stay subscribed; the clients' ones are removed by the reset itself
  "push_subscriptions",
] as const;
