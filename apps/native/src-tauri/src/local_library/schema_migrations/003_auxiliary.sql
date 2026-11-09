CREATE TABLE IF NOT EXISTS keyed_values (
 key TEXT PRIMARY KEY, version INTEGER NOT NULL CHECK(version>0),
 value_bytes BLOB NOT NULL, digest BLOB NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS workspace_reservations (
 workspace_id TEXT PRIMARY KEY REFERENCES streams(stream_id),
 attempt_id TEXT NOT NULL, token TEXT NOT NULL UNIQUE,
 state TEXT NOT NULL CHECK(state IN ('reserved','populated','published'))
) STRICT;
