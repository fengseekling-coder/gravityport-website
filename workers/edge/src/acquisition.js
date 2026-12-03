// GitHub exposes cumulative per-asset requests and a separate 14-day referral ranking.
import { analyticsDayKey } from "./util.js";
import { classifyDownload } from "./counters.js";

const REPO = "https://api.github.com/repos/fengseekling-coder/gravityport";

async function github(path, token) {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "GravityPort-admin" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(REPO + path, {
    headers, redirect: "error", signal: AbortSignal.timeout(6500),
    ...(token ? { cache: "no-store" } : { cf: { cacheEverything: true, cacheTtlByStatus: { "200-299": 300, "400-599": 0 } } }),
  });
  if (!response.ok) throw new Error(String(response.status));
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error("Invalid response");
  return rows;
}

export function installerReleases(releases) {
  return releases.filter((r) => !r.draft && !r.prerelease && r.published_at)
    .sort((a, b) => b.published_at.localeCompare(a.published_at)).slice(0, 5)
    .map((r) => ({
      tag: r.tag_name, publishedAt: r.published_at,
      files: r.assets.filter((a) => classifyDownload(a.name) === "desktop")
        .map((a) => ({ id: String(a.id), name: a.name, requests: a.download_count, createdDay: analyticsDayKey(Date.parse(a.created_at)) })),
    }));
}

function fetchReleases() {
  return github("/releases?per_page=100").then(installerReleases);
}

// Take one opening sample at Pacific midnight. Ignore the other UTC trigger
// and late deliveries so a delayed sample cannot masquerade as midnight.
export async function snapshotGithub(db, scheduledTime, now = Date.now()) {
  const day = analyticsDayKey(scheduledTime);
  if (day === analyticsDayKey(scheduledTime - 60000) || Math.abs(now - scheduledTime) > 5 * 60000) return;
  const releases = await fetchReleases();
  const files = releases.flatMap((release) => release.files);
  if (files.length) await db.batch(files.map((f) => db.prepare(
    "INSERT OR IGNORE INTO counters (day, kind, key, count) VALUES (?, 'github_opening', ?, ?)"
  ).bind(day, f.id, f.requests)));
}

export async function githubAcquisition(token) {
  const [releases, referrers] = await Promise.allSettled([
    fetchReleases(),
    token ? github("/traffic/popular/referrers", token) : null,
  ]);
  return {
    releases: releases.status === "fulfilled" ? releases.value : null,
    referrers: referrers.status === "fulfilled" ? referrers.value : null,
    trafficStatus: !token ? "unconfigured" : referrers.status === "fulfilled" ? "ok" : "unavailable",
  };
}

export async function siteAcquisition(db, days, dailyActive) {
  const start7 = days.at(-7);
  const rows = (await db.prepare(
    "SELECT kind, key, SUM(count) AS month, SUM(CASE WHEN day = ? THEN count ELSE 0 END) AS today, SUM(CASE WHEN day >= ? THEN count ELSE 0 END) AS week " +
    "FROM counters WHERE day BETWEEN ? AND ? AND kind IN ('page_referrer','page_ref','desktop_ref','page_country','download_file') GROUP BY kind, key"
  ).bind(days.at(-1), start7, days[0], days.at(-1)).all()).results;
  const openings = (await db.prepare("SELECT day,key,count FROM counters WHERE day IN (?,?,?) AND kind='github_opening'")
    .bind(days.at(-1), start7, days[0]).all()).results;
  function period(length, column) {
    const dates = days.slice(-length);
    const counts = (kind) => Object.fromEntries(rows.filter((r) => r.kind === kind && r[column] > 0)
      .map((r) => [r.key, Number(r[column])]));
    const installs = new Set(dailyActive.filter((r) => r.day >= dates[0] && r.day <= dates.at(-1) && r.first_launch)
      .map((r) => r.install_id));
    const files = Object.fromEntries(Object.entries(counts("download_file"))
      .filter(([name]) => classifyDownload(name) === "desktop"));
    return {
      installerFiles: files,
      githubOpening: Object.fromEntries(openings.filter((r) => r.day === dates[0]).map((r) => [r.key, r.count])),
      start: dates[0], end: dates.at(-1), referrers: counts("page_referrer"), tags: counts("page_ref"),
      installerSources: counts("desktop_ref"), countries: counts("page_country"),
      installers: Object.values(files).reduce((sum, n) => sum + n, 0), firstInstalls: installs.size,
    };
  }
  return { today: period(1, "today"), week: period(7, "week"), month: period(30, "month") };
}
