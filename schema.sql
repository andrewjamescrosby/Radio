-- Family profiles and their ten presets.
CREATE TABLE IF NOT EXISTS people (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS presets (
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  position  INTEGER NOT NULL CHECK (position BETWEEN 1 AND 10),
  name      TEXT NOT NULL,
  url       TEXT NOT NULL DEFAULT '',
  logo      TEXT NOT NULL DEFAULT '',
  find      TEXT NOT NULL DEFAULT '',
  cc        TEXT NOT NULL DEFAULT '',
  tile      TEXT NOT NULL DEFAULT '', -- '', 'light' or 'dark' (logo background)
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (person_id, position)
);

INSERT OR IGNORE INTO people (name) VALUES ('Andrew'), ('Vicky'), ('Ben');
