CREATE TABLE IF NOT EXISTS newsletter_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  source TEXT NOT NULL,
  subscription_version TEXT NOT NULL,
  started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ended_at TEXT,
  end_reason TEXT CHECK (end_reason IN ('withdrawn', 'superseded')),
  CHECK (
    (ended_at IS NULL AND end_reason IS NULL) OR
    (ended_at IS NOT NULL AND end_reason IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS newsletter_subscriptions_one_active_per_email
  ON newsletter_subscriptions(email COLLATE NOCASE)
  WHERE ended_at IS NULL;
