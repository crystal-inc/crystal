-- People waiting for Crystal on Windows or Linux. Apart from
-- waitlist_subscribers, who joined the earlier waitlist for access to Crystal.
CREATE TABLE desktop_waitlist (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  -- Null when the browser names neither: they joined from a Mac or a phone.
  os TEXT CHECK (os IN ('windows', 'linux')),
  arch TEXT CHECK (arch IN ('x64', 'arm64')),
  locale TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
