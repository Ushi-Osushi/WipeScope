CREATE TABLE IF NOT EXISTS rooms (
  room TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  created TEXT NOT NULL,
  updated TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pulls (
  room TEXT NOT NULL,
  id TEXT NOT NULL,
  idx INTEGER NOT NULL,
  uploaded TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  start TEXT, dur INTEGER, end_reason TEXT, zone TEXT,
  data BLOB NOT NULL,
  PRIMARY KEY (room, id)
);
CREATE INDEX IF NOT EXISTS pulls_room_idx ON pulls (room, idx);
CREATE INDEX IF NOT EXISTS rooms_updated ON rooms (updated);
