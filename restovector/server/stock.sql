CREATE TABLE stock_products (
  id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  unit TEXT NOT NULL CHECK(unit IN ('g','kg','ml','l','pcs')),
  combined INTEGER NOT NULL CHECK(combined IN (0,1) AND (combined=0 OR unit<>'pcs'))
) STRICT;
CREATE TABLE stock_balances (
  product TEXT NOT NULL REFERENCES stock_products, place TEXT NOT NULL CHECK(place IN ('warehouse','kitchen')),
  quantity INTEGER NOT NULL CHECK(quantity>=0), pieces INTEGER NOT NULL CHECK(pieces>=0),
  cents INTEGER NOT NULL CHECK(cents>=0), basis_quantity INTEGER NOT NULL CHECK(basis_quantity>=0),
  basis_cents INTEGER NOT NULL CHECK(basis_cents>=0), PRIMARY KEY(product,place)
) STRICT;
CREATE TABLE stock_movements (
  seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, at INTEGER NOT NULL,
  employee TEXT NOT NULL REFERENCES employees, product TEXT NOT NULL REFERENCES stock_products,
  kind TEXT NOT NULL CHECK(kind IN ('receive','transfer')),
  quantity INTEGER NOT NULL CHECK(quantity>0), pieces INTEGER NOT NULL CHECK(pieces>=0),
  cents INTEGER NOT NULL CHECK(cents>=0)
) STRICT;
CREATE INDEX stock_history_kind ON stock_movements(kind,seq);
PRAGMA user_version=2;
