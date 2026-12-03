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

-- mechanic knowledge (ギミック単位の記録): one row per pull, records without names or character IDs
CREATE TABLE IF NOT EXISTS kn_pulls (
  src TEXT PRIMARY KEY,          -- zone@local start time: the same pull sent by several party members is kept once
  zone TEXT NOT NULL,
  day TEXT,
  uploaded TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  records INTEGER NOT NULL,
  data BLOB NOT NULL             -- gzip(JSON {v, kind, samples}) as re-written by the server after checking
);
CREATE INDEX IF NOT EXISTS kn_uploaded ON kn_pulls (uploaded);
-- uploads per sender per day (sender = hash of the IP address and the day; the address itself is not stored)
CREATE TABLE IF NOT EXISTS kn_limits (
  who TEXT NOT NULL,
  day TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (who, day)
);
