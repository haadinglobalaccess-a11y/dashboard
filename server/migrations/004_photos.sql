-- Uploaded profile photos, kept in the database so they survive on hosts without a permanent disk
-- and are included in database backups. Served at /api/photos/<name>.
CREATE TABLE photos (
  name TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
