-- `os` becomes the system someone joined from, whichever it is: windows, linux,
-- macos, ios, android, chromeos or other. The names are the landing's
-- (visitor-client.ts), so a new one needs no migration. SQLite cannot drop a
-- CHECK, so the table is made again with its rows.
CREATE TABLE desktop_waitlist_next (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  -- Null only for rows from before this change.
  os TEXT,
  arch TEXT CHECK (arch IN ('x64', 'arm64')),
  locale TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
INSERT INTO desktop_waitlist_next (id, email, os, arch, locale, created_at)
SELECT id, email, os, arch, locale, created_at FROM desktop_waitlist;
DROP TABLE desktop_waitlist;
ALTER TABLE desktop_waitlist_next RENAME TO desktop_waitlist;
