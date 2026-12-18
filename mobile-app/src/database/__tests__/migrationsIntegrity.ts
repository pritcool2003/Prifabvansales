/**
 * WatermelonDB Schema & Migration Integrity Validator
 *
 * This module performs static verification of schema definition, model alignment,
 * and migration rules at compile/build time without requiring Jest global types.
 *
 * Can be imported and run in health-checks or CI steps via `validateSchemaIntegrity()`.
 */

import { schema } from '../schema';
import { migrations } from '../migrations';

// ─── Model imports ───────────────────────────────────────────────────────────
import { Product } from '../models/Product';
import { Customer } from '../models/Customer';
import { Order } from '../models/Order';
import { OrderItem } from '../models/OrderItem';
import { SyncQueue } from '../models/SyncQueue';
import Promotion from '../models/Promotion';
import LoadRequest from '../models/LoadRequest';
import LoadRequestItem from '../models/LoadRequestItem';
import BeatPlan from '../models/BeatPlan';
import BeatPlanItem from '../models/BeatPlanItem';
import Invoice from '../models/Invoice';
import SalesReturn from '../models/SalesReturn';
import ReturnItem from '../models/ReturnItem';
import MerchandisingVisit from '../models/MerchandisingVisit';
import MerchandisingPhoto from '../models/MerchandisingPhoto';
import CompetitorTracking from '../models/CompetitorTracking';
import Collection from '../models/Collection';
import CustomerVisit from '../models/CustomerVisit';
import Settlement from '../models/Settlement';
import StockCount from '../models/StockCount';
import CustomerPricing from '../models/CustomerPricing';

type SchemaColumn = {
    name: string;
    type: string;
    isOptional?: boolean;
    isIndexed?: boolean;
};

type SchemaTable = {
    name: string;
    columns: SchemaColumn[];
};

function getSchemaTableMap(): Map<string, SchemaTable> {
    const map = new Map<string, SchemaTable>();
    for (const table of (schema as any).tables) {
        const columns: SchemaColumn[] = Object.values((table as any).columns || (table as any).columnArray || {});
        const normalizedColumns: SchemaColumn[] = [];
        if (Array.isArray(columns)) {
            normalizedColumns.push(...columns);
        } else {
            for (const [, col] of Object.entries(columns as Record<string, any>)) {
                normalizedColumns.push(col as SchemaColumn);
            }
        }
        map.set(table.name, { name: table.name, columns: normalizedColumns });
    }
    return map;
}

function getSchemaColumnNames(tableName: string): Set<string> {
    const tableMap = getSchemaTableMap();
    const table = tableMap.get(tableName);
    if (!table) return new Set();
    return new Set(table.columns.map((c) => c.name));
}

const ALL_MODELS = [
    Product,
    Customer,
    Order,
    OrderItem,
    SyncQueue,
    Promotion,
    LoadRequest,
    LoadRequestItem,
    BeatPlan,
    BeatPlanItem,
    Invoice,
    SalesReturn,
    ReturnItem,
    MerchandisingVisit,
    MerchandisingPhoto,
    CompetitorTracking,
    Collection,
    CustomerVisit,
    Settlement,
    StockCount,
    CustomerPricing,
] as const;

const EXPECTED_MODEL_FIELDS: Record<string, string[]> = {
    products: [
        'server_id', 'name', 'description', 'category_id', 'price', 'cost',
        'stock_quantity', 'min_stock_level', 'barcode', 'sku', 'status',
        'vat_class', 'synced_at', 'created_at', 'updated_at',
    ],
    customers: [
        'server_id', 'name', 'email', 'phone', 'address', 'city', 'postal_code',
        'credit_limit', 'current_balance', 'status', 'trn', 'emirate',
        'credit_days', 'is_blocked', 'synced_at', 'created_at', 'updated_at',
    ],
    customer_pricing: [
        'server_id', 'customer_id', 'product_id', 'special_price',
        'effective_date', 'expiry_date', 'is_active', 'synced_at',
        'created_at', 'updated_at',
    ],
    orders: [
        'server_id', 'client_request_id', 'customer_id', 'order_number',
        'order_date', 'total_amount', 'status', 'payment_status',
        'total_discount_amount', 'delivery_date_planned', 'notes',
        'salesman_id', 'synced_at', 'created_at', 'updated_at',
    ],
    order_items: [
        'server_id', 'order_id', 'product_id', 'quantity',
        'unit_price', 'total_price', 'synced_at', 'created_at',
    ],
    promotions: [
        'name', 'type', 'start_date', 'end_date', 'is_active', 'priority',
        'min_qty', 'min_amount', 'product_ids', 'category_ids', 'customer_ids',
        'discount_percent', 'discount_amount', 'free_product_id', 'free_quantity',
    ],
    load_requests: ['salesman_id', 'van_id', 'status', 'created_at'],
    load_request_items: ['load_request_id', 'product_id', 'quantity'],
    beat_plans: ['salesman_id', 'date', 'status', 'created_at'],
    beat_plan_items: ['beat_plan_id', 'customer_id', 'sequence', 'is_mandatory', 'status'],
    invoices: ['order_id', 'invoice_no', 'grand_total', 'status', 'qr_code', 'submission_status', 'created_at'],
    sales_returns: [
        'server_id', 'client_request_id', 'customer_id', 'order_id',
        'invoice_id', 'reason', 'photo_url', 'status', 'total_amount',
        'notes', 'synced_at', 'created_at',
    ],
    return_items: ['return_id', 'product_id', 'quantity', 'reason', 'condition', 'price', 'total'],
    merchandising_visits: ['user_id', 'customer_id', 'visit_date', 'notes', 'compliance_score', 'created_at', 'updated_at'],
    merchandising_photos: ['visit_id', 'photo_url', 'photo_type', 'tags', 'created_at'],
    competitor_tracking: ['visit_id', 'brand_name', 'product_name', 'price', 'is_promo', 'promo_desc', 'stock_status', 'notes'],
    collections: [
        'server_id', 'client_request_id', 'customer_id', 'invoice_id',
        'method', 'amount', 'ref_no', 'receipt_no', 'status', 'notes',
        'collected_at', 'synced_at', 'created_at',
    ],
    customer_visits: [
        'server_id', 'client_request_id', 'customer_id', 'status',
        'check_in_time', 'check_out_time', 'check_in_lat', 'check_in_lng',
        'check_out_lat', 'check_out_lng', 'notes', 'synced_at', 'created_at',
    ],
    settlements: [
        'server_id', 'client_request_id', 'business_date', 'status',
        'expected_cash', 'actual_cash', 'cash_variance', 'notes',
        'payload', 'synced_at', 'created_at',
    ],
    stock_counts: [
        'settlement_id', 'product_id', 'product_name', 'expected_qty',
        'actual_qty', 'variance', 'notes', 'created_at',
    ],
    sync_queue: [
        'table_name', 'record_id', 'client_request_id', 'action',
        'payload', 'status', 'retry_count', 'next_retry_at',
        'last_attempt_at', 'error_message', 'created_at',
    ],
};

function assert(condition: boolean, message: string): void {
    if (!condition) {
        throw new Error(`[Schema Integrity Error] ${message}`);
    }
}

export function validateSchemaIntegrity(): { success: boolean; errors: string[] } {
    const errors: string[] = [];
    const tableMap = getSchemaTableMap();
    const schemaTableNames = new Set(tableMap.keys());

    const check = (condition: boolean, msg: string) => {
        if (!condition) errors.push(msg);
    };

    check(schema.version > 0 && Number.isInteger(schema.version), 'Schema version must be a positive integer');
    check(schemaTableNames.size === 21, `Expected 21 tables in schema, found ${schemaTableNames.size}`);

    for (const [tableName, table] of tableMap) {
        check(table.columns.length > 0, `Table '${tableName}' has no columns`);
        const colNames = table.columns.map((c) => c.name);
        const uniqueNames = new Set(colNames);
        check(uniqueNames.size === colNames.length, `Table '${tableName}' has duplicate columns`);
    }

    for (const ModelClass of ALL_MODELS) {
        const tableName = (ModelClass as any).table;
        check(tableMap.has(tableName), `Model '${ModelClass.name}' references non-existent table '${tableName}'`);
    }

    const modelTableNames = new Set(ALL_MODELS.map((m) => (m as any).table));
    for (const schemaTableName of tableMap.keys()) {
        check(modelTableNames.has(schemaTableName), `Schema table '${schemaTableName}' has no registered model`);
    }

    for (const [tableName, expectedColumns] of Object.entries(EXPECTED_MODEL_FIELDS)) {
        const schemaColumns = getSchemaColumnNames(tableName);
        for (const col of expectedColumns) {
            check(schemaColumns.has(col), `Table '${tableName}' missing expected column '${col}' in schema.ts`);
        }
        for (const col of schemaColumns) {
            check(expectedColumns.includes(col), `Table '${tableName}' has unexpected column '${col}' in schema.ts`);
        }
    }

    const migrationList = (migrations as any).migrations as Array<{ toVersion: number; steps?: any[] }>;
    check(Array.isArray(migrationList), 'Migrations must be an array');

    for (let i = 1; i < migrationList.length; i++) {
        check(
            migrationList[i].toVersion > migrationList[i - 1].toVersion,
            `Migration versions must be strictly ascending: ${migrationList[i - 1].toVersion} >= ${migrationList[i].toVersion}`
        );
    }

    if (migrationList.length > 0) {
        const maxVersion = Math.max(...migrationList.map((m) => m.toVersion));
        check(maxVersion === schema.version, `Max migration version (${maxVersion}) does not match schema version (${schema.version})`);
    } else {
        check(schema.version === 1, `Clean slate schema without migrations must be version 1 (found v${schema.version})`);
    }

    return {
        success: errors.length === 0,
        errors,
    };
}
