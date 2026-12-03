// Daily maintenance (cron 17 11 * * *): installations not seen for more than
// 90 days are folded into cumulative counters and then deleted, so the
// known-installation and first-launch totals survive while the per-install
// rows (which carry no retention promise) do not. daily_active rows older
// than 32 days are deleted (the trend window is 30 days). counters stay.

import { analyticsDayKey, recentDayKeys, DAY_MS } from "./util.js";

/** @const {number} */
export const INSTALL_RETENTION_DAYS = 90;

/** @const {number} */
export const DAILY_ACTIVE_RETENTION_DAYS = 32;

/**
 * @param {{prepare: StatsDb["prepare"], batch: StatsDb["batch"]}} env STATS binding.
 * @param {number} [nowMs] Epoch milliseconds; defaults to the current time.
 * @returns {Promise<void>}
 */
export async function runMaintenance(env, nowMs = Date.now()) {
  const cutoff = nowMs - INSTALL_RETENTION_DAYS * DAY_MS;
  const day = analyticsDayKey(nowMs);
  const dailyCutoff = recentDayKeys(nowMs, DAILY_ACTIVE_RETENTION_DAYS)[0];
  // Fold exactly the set being deleted. Retried/concurrent cron invocations
  // cannot count the same expired installations twice.
  await env.batch([
    env.prepare(
      "INSERT INTO counters(day,kind,key,count) " +
      "SELECT ?, 'install_platform', platform, COUNT(*) FROM installs WHERE last_seen_at < ? GROUP BY platform " +
      "ON CONFLICT(day,kind,key) DO UPDATE SET count = count + excluded.count"
    ).bind(day, cutoff),
    env.prepare(
      "INSERT INTO counters(day,kind,key,count) " +
      "SELECT ?, 'install_total', 'all', COUNT(*) FROM installs WHERE last_seen_at < ? HAVING COUNT(*) > 0 " +
      "ON CONFLICT(day,kind,key) DO UPDATE SET count = count + excluded.count"
    ).bind(day, cutoff),
    env.prepare(
      "INSERT INTO counters(day,kind,key,count) " +
      "SELECT ?, 'install_first_launch', 'all', COUNT(*) FROM installs WHERE last_seen_at < ? AND first_launch=1 HAVING COUNT(*) > 0 " +
      "ON CONFLICT(day,kind,key) DO UPDATE SET count = count + excluded.count"
    ).bind(day, cutoff),
    env.prepare("DELETE FROM install_versions WHERE install_id IN (SELECT install_id FROM installs WHERE last_seen_at < ?)").bind(cutoff),
    env.prepare("DELETE FROM installs WHERE last_seen_at < ?").bind(cutoff),
    env.prepare(
      "INSERT INTO daily_user_totals(day, active, first_installs) " +
      "SELECT day, COUNT(*), SUM(first_launch) FROM daily_active WHERE day < ? GROUP BY day " +
      "ON CONFLICT(day) DO UPDATE SET active = excluded.active, first_installs = excluded.first_installs"
    ).bind(dailyCutoff),
    env.prepare("DELETE FROM daily_active WHERE day < ?").bind(dailyCutoff),
  ]);
}
