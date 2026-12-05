CREATE TABLE prep_versions(
 version_id TEXT PRIMARY KEY REFERENCES recipe_versions, product TEXT NOT NULL REFERENCES stock_products
) STRICT;
CREATE TABLE prep_batches(
 id TEXT PRIMARY KEY, version_id TEXT NOT NULL REFERENCES prep_versions, output INTEGER NOT NULL CHECK(output>0),
 cost INTEGER NOT NULL CHECK(cost>=0), actor TEXT NOT NULL REFERENCES employees, at INTEGER NOT NULL
) STRICT;
CREATE TABLE prep_usage(
 batch TEXT NOT NULL REFERENCES prep_batches, product TEXT NOT NULL REFERENCES stock_products,
 quantity INTEGER NOT NULL CHECK(quantity>0), pieces INTEGER NOT NULL CHECK(pieces>=0),
 cost INTEGER NOT NULL CHECK(cost>=0), PRIMARY KEY(batch,product)
) STRICT;
CREATE TABLE dining_tables(
 id TEXT PRIMARY KEY, hall TEXT NOT NULL, name TEXT NOT NULL, seats INTEGER NOT NULL CHECK(seats>0), UNIQUE(hall,name)
) STRICT;
PRAGMA user_version=4;
