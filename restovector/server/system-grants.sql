INSERT OR IGNORE INTO permissions VALUES('bar'),('equipment');
INSERT OR IGNORE INTO grants SELECT role,'bar' FROM grants JOIN roles ON roles.id=grants.role
 WHERE permission='production' AND roles.name IN ('Бармен','Шеф');
DELETE FROM grants WHERE permission='production' AND role IN (SELECT id FROM roles WHERE name='Бармен');
