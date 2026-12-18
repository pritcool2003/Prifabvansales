-- Customers: TRN, Emirate, VAT treatment, Arabic name
ALTER TABLE customers ADD COLUMN trn TEXT;
ALTER TABLE customers ADD COLUMN emirate TEXT CHECK (emirate IN ('AbuDhabi','Dubai','Sharjah','Ajman','UAQ','RAK','Fujairah')) DEFAULT 'Dubai';
ALTER TABLE customers ADD COLUMN vat_treatment TEXT CHECK (vat_treatment IN ('Registered','NonRegistered','Export')) DEFAULT 'Registered';
ALTER TABLE customers ADD COLUMN bilingual_name_ar TEXT;

-- Products: VAT class, HSN
ALTER TABLE products ADD COLUMN vat_class TEXT CHECK (vat_class IN ('Standard5','Zero','Exempt')) DEFAULT 'Standard5';
ALTER TABLE products ADD COLUMN hsn TEXT;

-- Invoices: place of supply, simplified flag, FX fields
ALTER TABLE invoices ADD COLUMN place_of_supply_emirate TEXT DEFAULT 'Dubai';
ALTER TABLE invoices ADD COLUMN is_simplified INTEGER DEFAULT 1; -- 1=true
ALTER TABLE invoices ADD COLUMN fx_currency TEXT;
ALTER TABLE invoices ADD COLUMN fx_rate REAL;

-- Company settings
CREATE TABLE IF NOT EXISTS settings_company (
  id INTEGER PRIMARY KEY CHECK (id=1),
  company_name TEXT,
  company_name_ar TEXT,
  company_trn TEXT,
  company_address TEXT,
  company_address_ar TEXT,
  bilingual_prints INTEGER DEFAULT 1
);
INSERT OR IGNORE INTO settings_company(id, company_name, bilingual_prints) VALUES (1, 'Your Company', 1);

-- Document series
CREATE TABLE IF NOT EXISTS document_series (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT,                -- 'SO','DO','SI','CN','DN','VT','VR','DC'
  branch TEXT DEFAULT 'MAIN',
  prefix TEXT NOT NULL,
  next_no INTEGER NOT NULL DEFAULT 1,
  padding INTEGER NOT NULL DEFAULT 5,
  active INTEGER DEFAULT 1
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_series_unique ON document_series(type, branch, active);

-- Audit log
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  ts DATETIME DEFAULT CURRENT_TIMESTAMP,
  entity TEXT,
  entity_id INTEGER,
  action TEXT,              -- 'CREATE','UPDATE','STATUS','PRINT'
  diff_json TEXT
);

-- Credit Notes / Debit Notes (headers + lines)
CREATE TABLE IF NOT EXISTS credit_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number TEXT, date TEXT, customer_id INTEGER,
  original_invoice_id INTEGER,
  place_of_supply_emirate TEXT,
  currency TEXT DEFAULT 'AED',
  total_ex_vat REAL DEFAULT 0,
  total_vat REAL DEFAULT 0,
  total_inc_vat REAL DEFAULT 0,
  vat_breakdown_json TEXT,
  status TEXT DEFAULT 'Draft' -- Draft, Posted, Cancelled
);
CREATE TABLE IF NOT EXISTS credit_note_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  credit_note_id INTEGER, product_id INTEGER,
  description TEXT, qty REAL, unit_price REAL,
  vat_class TEXT, vat_amount REAL, line_total_ex_vat REAL, line_total_inc_vat REAL
);

CREATE TABLE IF NOT EXISTS debit_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number TEXT, date TEXT, customer_id INTEGER,
  original_invoice_id INTEGER,
  place_of_supply_emirate TEXT,
  currency TEXT DEFAULT 'AED',
  total_ex_vat REAL DEFAULT 0,
  total_vat REAL DEFAULT 0,
  total_inc_vat REAL DEFAULT 0,
  vat_breakdown_json TEXT,
  status TEXT DEFAULT 'Draft'
);
CREATE TABLE IF NOT EXISTS debit_note_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  debit_note_id INTEGER, product_id INTEGER,
  description TEXT, qty REAL, unit_price REAL,
  vat_class TEXT, vat_amount REAL, line_total_ex_vat REAL, line_total_inc_vat REAL
);
