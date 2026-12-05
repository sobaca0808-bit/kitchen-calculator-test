CREATE INDEX IF NOT EXISTS receipt_operation ON receipts(operation);
CREATE TABLE recovery_gate(singleton INTEGER PRIMARY KEY CHECK(singleton=1), held INTEGER NOT NULL CHECK(held IN (0,1))) STRICT;
INSERT INTO recovery_gate VALUES(1,0);
CREATE TABLE recipe_versions(
 id TEXT PRIMARY KEY, recipe TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0),
 name TEXT NOT NULL, zone TEXT NOT NULL, price INTEGER NOT NULL CHECK(price>=0),
 inputs TEXT NOT NULL, author TEXT NOT NULL REFERENCES employees, at INTEGER NOT NULL,
 UNIQUE(recipe,version)
) STRICT;
CREATE TABLE dining_orders(
 id TEXT PRIMARY KEY, employee TEXT NOT NULL REFERENCES employees, table_name TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('open','closed','cancelled')), version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE order_items(
 id TEXT PRIMARY KEY, sale TEXT NOT NULL REFERENCES dining_orders, recipe_version TEXT NOT NULL REFERENCES recipe_versions,
 servings INTEGER NOT NULL CHECK(servings>0), comment TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('sent','ready','served','cancelled'))
) STRICT;
CREATE INDEX order_items_sale ON order_items(sale);
CREATE TABLE print_jobs(
 id TEXT PRIMARY KEY REFERENCES order_items, zone TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('queued','uncertain','done')), device TEXT
) STRICT;
CREATE TABLE sale_usage(
 item TEXT NOT NULL REFERENCES order_items, product TEXT NOT NULL REFERENCES stock_products,
 quantity INTEGER NOT NULL CHECK(quantity>0), pieces INTEGER NOT NULL CHECK(pieces>=0),
 cents INTEGER NOT NULL CHECK(cents>=0), PRIMARY KEY(item,product)
) STRICT;
CREATE TABLE test_payments(
 sale TEXT PRIMARY KEY REFERENCES dining_orders, receipt TEXT UNIQUE NOT NULL,
 cash INTEGER NOT NULL CHECK(cash>=0), card INTEGER NOT NULL CHECK(card>=0),
 cost INTEGER NOT NULL CHECK(cost>=0), at INTEGER NOT NULL, cashier TEXT NOT NULL REFERENCES employees
) STRICT;
PRAGMA user_version=3;
