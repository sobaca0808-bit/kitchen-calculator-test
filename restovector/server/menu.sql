CREATE TABLE menu_photos(digest TEXT PRIMARY KEY, mime TEXT NOT NULL, image BLOB NOT NULL) STRICT;
CREATE TABLE menu_cards(
 version_id TEXT PRIMARY KEY REFERENCES recipe_versions,
 description TEXT NOT NULL, category TEXT NOT NULL, yield_grams REAL,
 first_photo TEXT REFERENCES menu_photos, second_photo TEXT REFERENCES menu_photos
) STRICT;
PRAGMA user_version=6;
