-- Activity details still expire. The archive holds only a digest of the
-- random UUID and whether its first launch is already in the folded total.
ALTER TABLE installs ADD COLUMN dedup_hash BLOB;
CREATE TABLE archived_installs (
  dedup_hash BLOB PRIMARY KEY,
  first_launch INTEGER NOT NULL CHECK (first_launch IN (0, 1))
) WITHOUT ROWID;
