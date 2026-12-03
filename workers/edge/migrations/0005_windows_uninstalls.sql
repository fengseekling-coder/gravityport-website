-- Known Windows installation digests stay eligible after activity details expire.
CREATE TABLE IF NOT EXISTS windows_install_lifecycle (
  dedup_hash BLOB PRIMARY KEY,
  uninstalled_day TEXT
) WITHOUT ROWID;
INSERT OR IGNORE INTO windows_install_lifecycle(dedup_hash)
SELECT dedup_hash FROM installs WHERE platform = 'windows' AND dedup_hash IS NOT NULL;
