-- Keep the earliest first-launch report among the daily rows still retained.
-- This correction does not remove any activity or change installation IDs.
CREATE INDEX IF NOT EXISTS daily_first_install ON daily_active(install_id, day) WHERE first_launch = 1;
UPDATE daily_active AS later SET first_launch = 0
WHERE first_launch = 1 AND EXISTS (
  SELECT 1 FROM daily_active AS earlier
  WHERE earlier.install_id = later.install_id AND earlier.first_launch = 1 AND earlier.day < later.day
);

-- Only daily counts survive the expiry of per-install activity details.
CREATE TABLE IF NOT EXISTS daily_user_totals (
  day TEXT PRIMARY KEY,
  active INTEGER NOT NULL,
  first_installs INTEGER NOT NULL
);
