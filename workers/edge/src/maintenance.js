// Daily maintenance (cron 17 11 * * *): installations not seen for more than
// 90 days are folded into cumulative counters and then deleted, so the
// known-installation and first-launch totals survive while the per-install
// rows do not. A digest prevents a returning installation being folded twice.
// Daily activity details older than 32 days are replaced by daily totals.

import { analyticsDayKey, recentDayKeys, DAY_MS } from "./util.js";
import { installDigest } from "./telemetry.js";

/** @const {number} */
export const INSTALL_RETENTION_DAYS = 90;

/** @const {number} */
export const DAILY_ACTIVE_RETENTION_DAYS = 32;

// Pre-migration installations acquire a digest on their next report. Fill
// any remaining ones before expiring them, within D1's bind-parameter limit.
async function fillExpiredInstallDigests(db, cutoff) {
  const limit = 40;
  for (;;) {
    const { results } = await db.prepare(
      "SELECT install_id FROM installs WHERE last_seen_at < ? AND dedup_hash IS NULL LIMIT ?"
    ).bind(cutoff, limit).all();
    if (!results.length) return;
    const pairs = await Promise.all(results.map(async ({ install_id }) => [install_id, await installDigest(install_id)]));
    const values = pairs.map(() => "(?, ?)").join(", ");
    await db.prepare(
      `WITH hashes(id, digest) AS (VALUES ${values}) ` +
      "UPDATE installs SET dedup_hash = hashes.digest FROM hashes " +
      "WHERE installs.install_id = hashes.id AND installs.dedup_hash IS NULL"
    ).bind(...pairs.flat()).run();
    if (results.length < limit) return;
  }
}

/**
 * @param {{prepare: StatsDb["prepare"], batch: StatsDb["batch"]}} env STATS binding.
 * @param {number} [nowMs] Epoch milliseconds; defaults to the current time.
 * @returns {Promise<void>}
 */
export async function runMaintenance(env, nowMs = Date.now()) {
  const cutoff = nowMs - INSTALL_RETENTION_DAYS * DAY_MS;
  const day = analyticsDayKey(nowMs);
  const dailyCutoff = recentDayKeys(nowMs, DAILY_ACTIVE_RETENTION_DAYS)[0];
  await fillExpiredInstallDigests(env, cutoff);
  const expired = "last_seen_at < ? AND dedup_hash IS NOT NULL";
  const folded = "FROM installs i LEFT JOIN archived_installs a ON a.dedup_hash = i.dedup_hash " +
    "WHERE i.last_seen_at < ? AND i.dedup_hash IS NOT NULL ";
  // Fold exactly the set being deleted. Retried/concurrent cron invocations
  // cannot count the same expired installations twice.
  await env.batch([
    env.prepare(
      "INSERT INTO counters(day,kind,key,count) " +
      "SELECT ?, 'install_platform', i.platform, COUNT(*) " + folded + "AND a.dedup_hash IS NULL GROUP BY i.platform " +
      "ON CONFLICT(day,kind,key) DO UPDATE SET count = count + excluded.count"
    ).bind(day, cutoff),
    env.prepare(
      "INSERT INTO counters(day,kind,key,count) " +
      "SELECT ?, 'install_total', 'all', COUNT(*) " + folded + "AND a.dedup_hash IS NULL HAVING COUNT(*) > 0 " +
      "ON CONFLICT(day,kind,key) DO UPDATE SET count = count + excluded.count"
    ).bind(day, cutoff),
    env.prepare(
      "INSERT INTO counters(day,kind,key,count) " +
      "SELECT ?, 'install_first_launch', 'all', COUNT(*) " + folded +
      "AND i.first_launch = 1 AND COALESCE(a.first_launch, 0) = 0 HAVING COUNT(*) > 0 " +
      "ON CONFLICT(day,kind,key) DO UPDATE SET count = count + excluded.count"
    ).bind(day, cutoff),
    env.prepare(
      "INSERT INTO archived_installs(dedup_hash, first_launch) " +
      "SELECT dedup_hash, first_launch FROM installs WHERE " + expired + " " +
      "ON CONFLICT(dedup_hash) DO UPDATE SET first_launch = MAX(archived_installs.first_launch, excluded.first_launch)"
    ).bind(cutoff),
    env.prepare("DELETE FROM install_versions WHERE install_id IN (SELECT install_id FROM installs WHERE " + expired + ")").bind(cutoff),
    env.prepare("DELETE FROM installs WHERE " + expired).bind(cutoff),
    env.prepare(
      "INSERT INTO daily_user_totals(day, active, first_installs) " +
      "SELECT day, COUNT(*), SUM(first_launch) FROM daily_active WHERE day < ? GROUP BY day " +
      "ON CONFLICT(day) DO UPDATE SET active = excluded.active, first_installs = excluded.first_installs"
    ).bind(dailyCutoff),
    env.prepare("DELETE FROM daily_active WHERE day < ?").bind(dailyCutoff),
  ]);
}
