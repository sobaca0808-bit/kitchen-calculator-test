CREATE TABLE published_cards (
 version_id TEXT PRIMARY KEY REFERENCES recipe_versions,
 technology TEXT NOT NULL,
 portions REAL NOT NULL
) STRICT;
PRAGMA user_version=5;
