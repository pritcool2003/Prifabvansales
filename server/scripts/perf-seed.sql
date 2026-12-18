-- M4.8 performance dataset. Run ONLY against a scratch copy (vansales_perf). Adds: 10,000 products, 5,000 customers,
-- 20 salesmen, 3 warehouses, stock rows, 40,000 orders / invoices / collections and 100,000 ledger movements.
BEGIN;
INSERT INTO warehouses (id, name, location, created_at, updated_at)
SELECT 'perf-wh-' || g, 'Perf Warehouse ' || g, 'Dubai', now(), now() FROM generate_series(1,3) g;

INSERT INTO users (id, email, password, name, role, created_at, updated_at)
SELECT 'perf-sm-' || g, 'perf.sm' || g || '@example.com', 'x', 'Perf Salesman ' || g, 'SALESMAN', now(), now() FROM generate_series(1,20) g;

INSERT INTO products (id, item_code, name, price, cost, stock_quantity, created_at, updated_at, barcode, sku)
SELECT 'perf-p-' || g, 'PERF-P' || lpad(g::text,5,'0'), 'Perf Product ' || g || CASE g%7 WHEN 0 THEN ' Cola' WHEN 1 THEN ' Water' WHEN 2 THEN ' Juice' ELSE ' Snack' END,
       (5 + (g % 90))::numeric, (3 + (g % 60))::numeric, 300, now(), now(), '629' || lpad(g::text,10,'0'), 'SKU' || g
FROM generate_series(1,10000) g;

INSERT INTO customers (id, customer_code, name, email, phone, city, emirate, credit_limit, created_at, updated_at)
SELECT 'perf-c-' || g, 'PERF-C' || lpad(g::text,5,'0'), 'Perf Customer ' || g || ' Trading LLC', 'perf.c' || g || '@example.com', '05' || lpad(g::text,8,'0'),
       'Dubai', 'Dubai', 10000, now(), now()
FROM generate_series(1,5000) g;

INSERT INTO warehouse_stocks (id, warehouse_id, product_id, quantity, batch_key, stock_status, reserved_qty, updated_at)
SELECT 'perf-ws-' || w || '-' || p, 'perf-wh-' || w, 'perf-p-' || p, 100 + (p % 50), 'NO_BATCH', 'SALEABLE', 0, now()
FROM generate_series(1,3) w, generate_series(1,10000) p;

INSERT INTO van_stocks (id, salesman_id, product_id, batch_key, quantity, created_at, updated_at)
SELECT 'perf-vs-' || s || '-' || p, 'perf-sm-' || s, 'perf-p-' || p, 'NO_BATCH', 10 + (p % 20), now(), now()
FROM generate_series(1,20) s, generate_series(1,300) p;

INSERT INTO orders (id, customer_id, order_number, order_date, total_amount, status, payment_status, salesman_id, created_at, updated_at, order_type)
SELECT 'perf-o-' || g, 'perf-c-' || (1 + (g * 7) % 5000), 'PERF-O-' || g, now() - ((g % 90) || ' days')::interval, 200 + (g % 300),
       'CONFIRMED', 'UNPAID', 'perf-sm-' || (1 + g % 20), now() - ((g % 90) || ' days')::interval, now(), 'VAN_SALE'
FROM generate_series(1,40000) g;

INSERT INTO order_items (id, order_id, product_id, quantity, unit_price, total_price, created_at)
SELECT 'perf-oi-' || g || '-' || k, 'perf-o-' || g, 'perf-p-' || (1 + (g * 13 + k * 101) % 10000), 2 + k, 50 + k, (2 + k) * (50 + k), now()
FROM generate_series(1,40000) g, generate_series(0,1) k;

INSERT INTO invoices (id, order_id, invoice_no, tax_total, subtotal, grand_total, status, created_at, updated_at)
SELECT 'perf-i-' || g, 'perf-o-' || g, 'PERF-INV-' || g, (200 + (g % 300)) * 0.05, 200 + (g % 300), (200 + (g % 300)) * 1.05,
       (CASE g % 3 WHEN 0 THEN 'PAID' WHEN 1 THEN 'OPEN' ELSE 'PARTIALLY_PAID' END)::"InvoiceStatus", now() - ((g % 90) || ' days')::interval, now()
FROM generate_series(1,40000) g;

INSERT INTO invoice_items (id, invoice_id, product_id, qty, price, total, created_at)
SELECT 'perf-ii-' || g || '-' || k, 'perf-i-' || g, 'perf-p-' || (1 + (g * 13 + k * 101) % 10000), 2 + k, 50 + k, (2 + k) * (50 + k), now()
FROM generate_series(1,40000) g, generate_series(0,1) k;

INSERT INTO collections (id, customer_id, invoice_id, method, amount, receipt_no, collected_at, created_at, updated_at, received_by_id)
SELECT 'perf-col-' || g, 'perf-c-' || (1 + ((g*3) * 7) % 5000), 'perf-i-' || (g*3), 'CASH', (200 + ((g*3) % 300)) * 1.05, 'PERF-RC-' || g, now(), now(), now(), 'perf-sm-' || (1 + g % 20)
FROM generate_series(1,13000) g;

INSERT INTO stock_ledger (id, movement_type, product_id, batch_key, quantity, from_location, to_location, salesman_id, reference_type, reference_id, created_at)
SELECT 'perf-sl-' || g, (ARRAY['SALE','GRN','LOAD','UNLOAD','ADJUSTMENT'])[1 + g % 5], 'perf-p-' || (1 + (g * 17) % 10000), 'NO_BATCH', 1 + g % 12,
       CASE g % 5 WHEN 0 THEN 'VAN:perf-sm-' || (1 + g % 20) WHEN 1 THEN 'SUPPLIER' ELSE 'WH:perf-wh-' || (1 + g % 3) END,
       CASE g % 5 WHEN 0 THEN 'CUSTOMER' WHEN 1 THEN 'WH:perf-wh-' || (1 + g % 3) ELSE 'VAN:perf-sm-' || (1 + g % 20) END,
       'perf-sm-' || (1 + g % 20), 'Order', 'perf-o-' || (1 + g % 40000), now() - ((g % 90) || ' days')::interval
FROM generate_series(1,100000) g;
COMMIT;
ANALYZE;
