CREATE TABLE library_meta (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 library_id TEXT NOT NULL,
 account_id TEXT NOT NULL,
 head_sequence INTEGER NOT NULL DEFAULT 0 CHECK(head_sequence>=0)
) STRICT;
CREATE TABLE streams (
 stream_id TEXT PRIMARY KEY,
 kind TEXT NOT NULL CHECK(kind IN ('document','catalog')),
 checkpoint BLOB,
 checkpoint_sequence INTEGER NOT NULL DEFAULT 0 CHECK(checkpoint_sequence>=0),
 head_sequence INTEGER NOT NULL DEFAULT 0 CHECK(head_sequence>=checkpoint_sequence)
) STRICT;
CREATE TABLE append_receipts (
 operation_id TEXT PRIMARY KEY,
 stream_id TEXT NOT NULL REFERENCES streams(stream_id),
 sequence INTEGER NOT NULL UNIQUE CHECK(sequence>0),
 previous_sequence INTEGER NOT NULL CHECK(previous_sequence>=0 AND previous_sequence<sequence),
 digest BLOB NOT NULL
) STRICT;
CREATE TABLE journal_updates (
 sequence INTEGER PRIMARY KEY REFERENCES append_receipts(sequence),
 stream_id TEXT NOT NULL REFERENCES streams(stream_id),
 update_bytes BLOB NOT NULL
) STRICT;
CREATE INDEX journal_stream_sequence ON journal_updates(stream_id,sequence);
