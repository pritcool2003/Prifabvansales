import { appSchema, tableSchema } from '@nozbe/watermelondb';

export const schema = appSchema({
    version: 2,
    tables: [
        // ─── Core Master Data ────────────────────────────────────────
        tableSchema({
            name: 'products',
            columns: [
                { name: 'server_id', type: 'string', isIndexed: true },
                { name: 'name', type: 'string' },
                { name: 'description', type: 'string', isOptional: true },
                { name: 'category_id', type: 'string', isOptional: true },
                { name: 'price', type: 'number' },
                { name: 'cost', type: 'number' },
                { name: 'stock_quantity', type: 'number' },
                { name: 'min_stock_level', type: 'number' },
                { name: 'barcode', type: 'string', isOptional: true },
                { name: 'sku', type: 'string', isOptional: true },
                { name: 'status', type: 'string' },
                { name: 'vat_class', type: 'string' },
                { name: 'synced_at', type: 'number', isOptional: true },
                { name: 'created_at', type: 'number' },
                { name: 'updated_at', type: 'number' },
            ],
        }),
        tableSchema({
            name: 'customers',
            columns: [
                { name: 'server_id', type: 'string', isIndexed: true },
                { name: 'name', type: 'string' },
                { name: 'email', type: 'string', isOptional: true },
                { name: 'phone', type: 'string', isOptional: true },
                { name: 'address', type: 'string', isOptional: true },
                { name: 'city', type: 'string', isOptional: true },
                { name: 'postal_code', type: 'string', isOptional: true },
                { name: 'credit_limit', type: 'number' },
                { name: 'current_balance', type: 'number' },
                { name: 'status', type: 'string' },
                { name: 'trn', type: 'string', isOptional: true },
                { name: 'emirate', type: 'string' },
                { name: 'credit_days', type: 'number', isOptional: true },
                { name: 'is_blocked', type: 'boolean', isOptional: true },
                { name: 'synced_at', type: 'number', isOptional: true },
                { name: 'created_at', type: 'number' },
                { name: 'updated_at', type: 'number' },
            ],
        }),
        tableSchema({
            name: 'customer_pricing',
            columns: [
                { name: 'server_id', type: 'string', isIndexed: true },
                { name: 'customer_id', type: 'string', isIndexed: true },
                { name: 'product_id', type: 'string', isIndexed: true },
                { name: 'special_price', type: 'number' },
                { name: 'effective_date', type: 'number', isOptional: true },
                { name: 'expiry_date', type: 'number', isOptional: true },
                { name: 'is_active', type: 'boolean' },
                { name: 'synced_at', type: 'number', isOptional: true },
                { name: 'created_at', type: 'number' },
                { name: 'updated_at', type: 'number' },
            ],
        }),

        // ─── Orders ──────────────────────────────────────────────────
        tableSchema({
            name: 'orders',
            columns: [
                { name: 'server_id', type: 'string', isIndexed: true },
                { name: 'client_request_id', type: 'string', isOptional: true, isIndexed: true },
                { name: 'customer_id', type: 'string', isIndexed: true },
                { name: 'order_number', type: 'string' },
                { name: 'order_date', type: 'number' },
                { name: 'total_amount', type: 'number' },
                { name: 'status', type: 'string', isIndexed: true },
                { name: 'payment_status', type: 'string' },
                { name: 'total_discount_amount', type: 'number' },
                { name: 'delivery_date_planned', type: 'number', isOptional: true },
                { name: 'notes', type: 'string', isOptional: true },
                { name: 'salesman_id', type: 'string', isOptional: true },
                { name: 'synced_at', type: 'number', isOptional: true },
                { name: 'created_at', type: 'number' },
                { name: 'updated_at', type: 'number' },
            ],
        }),
        tableSchema({
            name: 'order_items',
            columns: [
                { name: 'server_id', type: 'string', isIndexed: true },
                { name: 'order_id', type: 'string', isIndexed: true },
                { name: 'product_id', type: 'string', isIndexed: true },
                { name: 'quantity', type: 'number' },
                { name: 'unit_price', type: 'number' },
                { name: 'total_price', type: 'number' },
                { name: 'synced_at', type: 'number', isOptional: true },
                { name: 'created_at', type: 'number' },
            ],
        }),

        // ─── Promotions ──────────────────────────────────────────────
        tableSchema({
            name: 'promotions',
            columns: [
                { name: 'name', type: 'string' },
                { name: 'type', type: 'string' },
                { name: 'start_date', type: 'number' },
                { name: 'end_date', type: 'number' },
                { name: 'is_active', type: 'boolean' },
                { name: 'priority', type: 'number' },
                { name: 'min_qty', type: 'number', isOptional: true },
                { name: 'min_amount', type: 'number', isOptional: true },
                { name: 'product_ids', type: 'string' },
                { name: 'category_ids', type: 'string' },
                { name: 'customer_ids', type: 'string' },
                { name: 'discount_percent', type: 'number', isOptional: true },
                { name: 'discount_amount', type: 'number', isOptional: true },
                { name: 'free_product_id', type: 'string', isOptional: true },
                { name: 'free_quantity', type: 'number', isOptional: true },
                // v2 (2026-12-24): SLAB / BUNDLE rule parameters as JSON text
                { name: 'rule_config', type: 'string', isOptional: true },
            ],
        }),

        // ─── Van Loading ─────────────────────────────────────────────
        tableSchema({
            name: 'load_requests',
            columns: [
                { name: 'salesman_id', type: 'string', isIndexed: true },
                { name: 'van_id', type: 'string', isOptional: true },
                { name: 'status', type: 'string' },
                { name: 'created_at', type: 'number' },
            ],
        }),
        tableSchema({
            name: 'load_request_items',
            columns: [
                { name: 'load_request_id', type: 'string', isIndexed: true },
                { name: 'product_id', type: 'string', isIndexed: true },
                { name: 'quantity', type: 'number' },
            ],
        }),

        // ─── Beat / Route Planning ───────────────────────────────────
        tableSchema({
            name: 'beat_plans',
            columns: [
                { name: 'salesman_id', type: 'string', isIndexed: true },
                { name: 'date', type: 'number' },
                { name: 'status', type: 'string' },
                { name: 'created_at', type: 'number' },
            ],
        }),
        tableSchema({
            name: 'beat_plan_items',
            columns: [
                { name: 'beat_plan_id', type: 'string', isIndexed: true },
                { name: 'customer_id', type: 'string', isIndexed: true },
                { name: 'sequence', type: 'number' },
                { name: 'is_mandatory', type: 'boolean' },
                { name: 'status', type: 'string' },
            ],
        }),

        // ─── Invoicing ───────────────────────────────────────────────
        tableSchema({
            name: 'invoices',
            columns: [
                { name: 'order_id', type: 'string', isIndexed: true },
                { name: 'invoice_no', type: 'string', isIndexed: true },
                { name: 'grand_total', type: 'number' },
                { name: 'status', type: 'string' },
                { name: 'qr_code', type: 'string', isOptional: true },
                { name: 'submission_status', type: 'string' },
                { name: 'created_at', type: 'number' },
            ],
        }),

        // ─── Sales Returns ───────────────────────────────────────────
        tableSchema({
            name: 'sales_returns',
            columns: [
                { name: 'server_id', type: 'string', isOptional: true, isIndexed: true },
                { name: 'client_request_id', type: 'string', isOptional: true, isIndexed: true },
                { name: 'customer_id', type: 'string', isIndexed: true },
                { name: 'order_id', type: 'string', isOptional: true },
                { name: 'invoice_id', type: 'string', isOptional: true },
                { name: 'reason', type: 'string', isOptional: true },
                { name: 'photo_url', type: 'string', isOptional: true },
                { name: 'status', type: 'string' },
                { name: 'total_amount', type: 'number' },
                { name: 'notes', type: 'string', isOptional: true },
                { name: 'synced_at', type: 'number', isOptional: true },
                { name: 'created_at', type: 'number' },
            ],
        }),
        tableSchema({
            name: 'return_items',
            columns: [
                { name: 'return_id', type: 'string', isIndexed: true },
                { name: 'product_id', type: 'string', isIndexed: true },
                { name: 'quantity', type: 'number' },
                { name: 'reason', type: 'string' },
                { name: 'condition', type: 'string' },
                { name: 'price', type: 'number' },
                { name: 'total', type: 'number' },
            ],
        }),

        // ─── Merchandising ───────────────────────────────────────────
        tableSchema({
            name: 'merchandising_visits',
            columns: [
                { name: 'user_id', type: 'string', isIndexed: true },
                { name: 'customer_id', type: 'string', isIndexed: true },
                { name: 'visit_date', type: 'number' },
                { name: 'notes', type: 'string', isOptional: true },
                { name: 'compliance_score', type: 'number' },
                { name: 'created_at', type: 'number' },
                { name: 'updated_at', type: 'number' },
            ],
        }),
        tableSchema({
            name: 'merchandising_photos',
            columns: [
                { name: 'visit_id', type: 'string', isIndexed: true },
                { name: 'photo_url', type: 'string' },
                { name: 'photo_type', type: 'string' },
                { name: 'tags', type: 'string', isOptional: true },
                { name: 'created_at', type: 'number' },
            ],
        }),
        tableSchema({
            name: 'competitor_tracking',
            columns: [
                { name: 'visit_id', type: 'string', isIndexed: true },
                { name: 'brand_name', type: 'string' },
                { name: 'product_name', type: 'string' },
                { name: 'price', type: 'number' },
                { name: 'is_promo', type: 'boolean' },
                { name: 'promo_desc', type: 'string', isOptional: true },
                { name: 'stock_status', type: 'string' },
                { name: 'notes', type: 'string', isOptional: true },
            ],
        }),

        // ─── Field Operations (Collections / Visits / Settlements) ──
        tableSchema({
            name: 'collections',
            columns: [
                { name: 'server_id', type: 'string', isOptional: true, isIndexed: true },
                { name: 'client_request_id', type: 'string', isOptional: true, isIndexed: true },
                { name: 'customer_id', type: 'string', isIndexed: true },
                { name: 'invoice_id', type: 'string', isIndexed: true },
                { name: 'method', type: 'string' },
                { name: 'amount', type: 'number' },
                { name: 'ref_no', type: 'string', isOptional: true },
                { name: 'receipt_no', type: 'string', isOptional: true },
                { name: 'status', type: 'string' },
                { name: 'notes', type: 'string', isOptional: true },
                { name: 'collected_at', type: 'number' },
                { name: 'synced_at', type: 'number', isOptional: true },
                { name: 'created_at', type: 'number' },
            ],
        }),
        tableSchema({
            name: 'customer_visits',
            columns: [
                { name: 'server_id', type: 'string', isOptional: true, isIndexed: true },
                { name: 'client_request_id', type: 'string', isOptional: true, isIndexed: true },
                { name: 'customer_id', type: 'string', isIndexed: true },
                { name: 'status', type: 'string' },
                { name: 'check_in_time', type: 'number' },
                { name: 'check_out_time', type: 'number', isOptional: true },
                { name: 'check_in_lat', type: 'number', isOptional: true },
                { name: 'check_in_lng', type: 'number', isOptional: true },
                { name: 'check_out_lat', type: 'number', isOptional: true },
                { name: 'check_out_lng', type: 'number', isOptional: true },
                { name: 'notes', type: 'string', isOptional: true },
                { name: 'synced_at', type: 'number', isOptional: true },
                { name: 'created_at', type: 'number' },
            ],
        }),
        tableSchema({
            name: 'settlements',
            columns: [
                { name: 'server_id', type: 'string', isOptional: true, isIndexed: true },
                { name: 'client_request_id', type: 'string', isOptional: true, isIndexed: true },
                { name: 'business_date', type: 'string' },
                { name: 'status', type: 'string' },
                { name: 'expected_cash', type: 'number' },
                { name: 'actual_cash', type: 'number' },
                { name: 'cash_variance', type: 'number' },
                { name: 'notes', type: 'string', isOptional: true },
                { name: 'payload', type: 'string' },
                { name: 'synced_at', type: 'number', isOptional: true },
                { name: 'created_at', type: 'number' },
            ],
        }),
        tableSchema({
            name: 'stock_counts',
            columns: [
                { name: 'settlement_id', type: 'string', isOptional: true, isIndexed: true },
                { name: 'product_id', type: 'string', isIndexed: true },
                { name: 'product_name', type: 'string', isOptional: true },
                { name: 'expected_qty', type: 'number' },
                { name: 'actual_qty', type: 'number' },
                { name: 'variance', type: 'number' },
                { name: 'notes', type: 'string', isOptional: true },
                { name: 'created_at', type: 'number' },
            ],
        }),

        // ─── Sync Infrastructure ─────────────────────────────────────
        tableSchema({
            name: 'sync_queue',
            columns: [
                { name: 'table_name', type: 'string' },
                { name: 'record_id', type: 'string' },
                { name: 'client_request_id', type: 'string', isOptional: true, isIndexed: true },
                { name: 'action', type: 'string' },
                { name: 'payload', type: 'string' },
                { name: 'status', type: 'string' },
                { name: 'retry_count', type: 'number' },
                { name: 'next_retry_at', type: 'number', isOptional: true },
                { name: 'last_attempt_at', type: 'number', isOptional: true },
                { name: 'error_message', type: 'string', isOptional: true },
                { name: 'created_at', type: 'number' },
            ],
        }),
    ],
});
