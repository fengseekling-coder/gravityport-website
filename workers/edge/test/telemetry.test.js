// Telemetry recording: parameter validation, both feed paths, v1 legacy
// handling, and the Los Angeles analytics-day boundaries.
import { describe, expect, it } from "vitest";
import { brokenStats, env, fetchWorker, resetStats, testEnv } from "./helpers.js";
import { analyticsDayKey } from "../src/util.js";
import { installDigest, recordTelemetry } from "../src/telemetry.js";
import { recordWindowsUninstall } from "../src/uninstall.js";
import { buildStats } from "../src/stats.js";
import { runMaintenance } from "../src/maintenance.js";

const BASE = "https://gravityport.azhuilab.com";
const ID = "123e4567-e89b-42d3-a456-426614174000";

function telemetryUrl(path, params) {
  const query = new URLSearchParams(params);
  return `${BASE}${path}?${query}`;
}

it("counts a known Windows removal once after archival, independently of first launches and daily activity", async () => {
  await resetStats();
  const endpoint = BASE + "/releases/gravityport/windows-uninstall";
  const digest = Array.from(new Uint8Array(await installDigest(ID)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const init = { method: "POST", headers: { "X-GravityPort-Install-Digest": digest } };
  expect((await fetchWorker(endpoint)).status).toBe(405);
  expect((await fetchWorker(endpoint, {method: "POST"})).status).toBe(400);
  expect((await fetchWorker(endpoint, init)).status).toBe(204);
  const firstDay = Date.parse("2026-01-10T12:00:00Z");
  const url = (platform) => new URL(telemetryUrl("/releases/latest.json", { ...VALID, event: "first_launch", platform }));
  await recordTelemetry(env.STATS, url("macos"), firstDay);
  await fetchWorker(endpoint, init);
  expect((await buildStats(env.STATS, firstDay)).windowsReportedUninstalls).toBe(0);
  await recordTelemetry(env.STATS, url("windows"), firstDay);
  const later = firstDay + 100 * 86400000;
  await runMaintenance(env.STATS, later);
  const before = await buildStats(env.STATS, later);
  const responses = await Promise.all([fetchWorker(endpoint, init), fetchWorker(endpoint, init)]);
  expect(responses.map((r) => r.status)).toEqual([204, 204]);
  const after = await buildStats(env.STATS, later);
  expect(after.windowsReportedUninstalls).toBe(1);
  expect(after.knownInstallationInstances).toBe(before.knownInstallationInstances);
  expect(after.reportedFirstLaunches).toBe(before.reportedFirstLaunches);
  expect(after.userHistory).toEqual(before.userHistory);
  expect(await installRows()).toEqual([]);
  const dayRow = () => env.STATS.prepare("SELECT uninstalled_day FROM windows_install_lifecycle").first();
  const initial = await dayRow();
  await recordTelemetry(env.STATS, url("windows"), later);
  await recordWindowsUninstall(new Request(endpoint, init), env.STATS, later);
  expect(await dayRow()).toEqual(initial);
});

const VALID = {
  event: "daily_active",
  telemetry_version: "2",
  install_id: ID,
  platform: "macos",
  arch: "arm64",
  version: "0.3.7",
};

async function installRows() {
  return (await env.STATS.prepare("SELECT * FROM installs").all()).results;
}

async function dailyRows() {
  return (await env.STATS.prepare("SELECT * FROM daily_active").all()).results;
}

async function installVersionRows() {
  return (await env.STATS.prepare("SELECT * FROM install_versions ORDER BY install_id, version").all()).results;
}

describe("telemetry", () => {
  it("records valid HEAD and GET reports on both feed paths", async () => {
    await resetStats();
    await env.RELEASES.put("releases/latest.json", "{}");
    await env.RELEASES.put("releases/gravityport/latest.json", "{}");
    await fetchWorker(telemetryUrl("/releases/latest.json", { ...VALID, event: "first_launch" }), { method: "HEAD" });
    await fetchWorker(telemetryUrl("/releases/gravityport/latest.json", VALID), { method: "GET" });
    const installs = await installRows();
    expect(installs.length).toBe(1);
    expect(installs[0].install_id).toBe(ID);
    expect(installs[0].first_launch).toBe(1);
    const daily = await dailyRows();
    expect(daily.length).toBe(1);
    // The day had a first_launch report, so the sticky flag is set even
    // though the last report of the day was a daily_active event.
    expect(daily[0].first_launch).toBe(1);
  });

  it("does not record invalid parameters", async () => {
    await resetStats();
    await env.RELEASES.put("releases/latest.json", "{}");
    const cases = [
      { install_id: "not-a-uuid" },
      { install_id: "123e4567-e89b-12d3-a456-426614174000" }, // not version 4
      { event: "page_view" },
      { platform: "linux" },
      { arch: "x".repeat(25) },
      { arch: "bad arch" },
      { version: "1.2.3.4" },
      { version: "latest" },
      { install_id: "" },
    ];
    for (const override of cases) {
      await fetchWorker(telemetryUrl("/releases/latest.json", { ...VALID, ...override }), { method: "HEAD" });
    }
    expect((await installRows()).length).toBe(0);
    expect((await dailyRows()).length).toBe(0);
  });

  it("records v1 telemetry as installations but not in the daily sets", async () => {
    await resetStats();
    await env.RELEASES.put("releases/latest.json", "{}");
    await fetchWorker(telemetryUrl("/releases/latest.json", { ...VALID, event: "first_launch", telemetry_version: "1" }), { method: "HEAD" });
    const installs = await installRows();
    expect(installs.length).toBe(1);
    expect(installs[0].first_launch).toBe(1);
    expect((await dailyRows()).length).toBe(0);
  });

  it("keeps the earliest first_seen_at and follows the latest platform/arch/version", async () => {
    await resetStats();
    await env.RELEASES.put("releases/gravityport/latest.json", "{}");
    await fetchWorker(telemetryUrl("/releases/gravityport/latest.json", { ...VALID, version: "0.3.6" }), { method: "GET" });
    const first = (await installRows())[0];
    await fetchWorker(telemetryUrl("/releases/gravityport/latest.json", { ...VALID, platform: "windows", arch: "x86_64", version: "0.3.7" }), { method: "GET" });
    const second = (await installRows())[0];
    expect(second.first_seen_at).toBe(first.first_seen_at);
    expect(second.last_seen_at).toBeGreaterThanOrEqual(first.last_seen_at);
    expect(second.platform).toBe("windows");
    expect(second.arch).toBe("x86_64");
    expect(second.version).toBe("0.3.7");
  });

  it("a later first_launch event marks the day", async () => {
    await resetStats();
    await env.RELEASES.put("releases/latest.json", "{}");
    await fetchWorker(telemetryUrl("/releases/latest.json", { ...VALID, event: "daily_active" }), { method: "GET" });
    expect(((await dailyRows())[0]).first_launch).toBe(0);
    await fetchWorker(telemetryUrl("/releases/latest.json", { ...VALID, event: "first_launch" }), { method: "GET" });
    expect(((await dailyRows())[0]).first_launch).toBe(1);
  });

  it("a 304 manifest response does not record telemetry", async () => {
    await resetStats();
    const object = await env.RELEASES.put("releases/latest.json", "{}");
    const etag = object.httpEtag;
    await fetchWorker(telemetryUrl("/releases/latest.json", VALID), { headers: { "if-none-match": etag } });
    expect((await installRows()).length).toBe(0);
  });

  it("records install_versions: new install, repeat, upgrade, downgrade, unknown version", async () => {
    await resetStats();
    await env.RELEASES.put("releases/latest.json", '{"version":"0.3.9"}');

    // 1. New install: from_version is null
    await fetchWorker(telemetryUrl("/releases/latest.json", { ...VALID, version: "0.3.8" }), { method: "GET" });
    let versions = await installVersionRows();
    expect(versions.length).toBe(1);
    expect(versions[0].version).toBe("0.3.8");
    expect(versions[0].from_version).toBeNull();
    expect(typeof versions[0].first_seen_at).toBe("number");
    const v038FirstSeen = versions[0].first_seen_at;

    // 2. Repeat report of the same version: no new row, first_seen_at unchanged
    await fetchWorker(telemetryUrl("/releases/latest.json", { ...VALID, version: "0.3.8" }), { method: "GET" });
    versions = await installVersionRows();
    expect(versions.length).toBe(1);
    expect(versions[0].first_seen_at).toBe(v038FirstSeen);

    // 3. Upgrade 0.3.8 -> 0.3.9: new row with from_version = 0.3.8
    await fetchWorker(telemetryUrl("/releases/latest.json", { ...VALID, version: "0.3.9" }), { method: "GET" });
    versions = await installVersionRows();
    expect(versions.length).toBe(2);
    const v039Row = versions.find((r) => r.version === "0.3.9");
    expect(v039Row).toBeDefined();
    expect(v039Row.from_version).toBe("0.3.8");
    expect(typeof v039Row.first_seen_at).toBe("number");

    // 4. Downgrade back to 0.3.8: no new row in install_versions, installs.version reverts to 0.3.8
    await fetchWorker(telemetryUrl("/releases/latest.json", { ...VALID, version: "0.3.8" }), { method: "GET" });
    versions = await installVersionRows();
    expect(versions.length).toBe(2);
    const installs = await installRows();
    expect(installs[0].version).toBe("0.3.8");

    // 5. unknown version is not written to install_versions
    // Telemetry validation rejects version: "unknown" upfront, and recordTelemetry skips unknown version
    await fetchWorker(telemetryUrl("/releases/latest.json", { ...VALID, version: "unknown" }), { method: "GET" });
    versions = await installVersionRows();
    expect(versions.length).toBe(2);
    expect(versions.some((r) => r.version === "unknown")).toBe(false);
  });

  it("manifest response bytes and status stay identical when writing install_versions fails", async () => {
    await resetStats();
    const manifestContent = '{"version":"0.3.9","assets":["app.zip"]}';
    await env.RELEASES.put("releases/latest.json", manifestContent);

    // Drop install_versions so that inserting into it throws an error in the batch
    await env.STATS.prepare("DROP TABLE IF EXISTS install_versions").run();

    const response = await fetchWorker(telemetryUrl("/releases/latest.json", VALID), { method: "GET" });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(manifestContent);
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");

    // Restore table for subsequent tests
    await env.STATS.prepare(
      "CREATE TABLE IF NOT EXISTS install_versions (" +
        "install_id TEXT NOT NULL, version TEXT NOT NULL, first_seen_at INTEGER, from_version TEXT, " +
        "PRIMARY KEY (install_id, version))"
    ).run();
  });

  it("never returns a 3xx for the update feed addresses", async () => {
    await env.RELEASES.put("releases/latest.json", "{}");
    await env.RELEASES.put("releases/gravityport/latest.json", "{}");
    for (const host of ["gravityport.azhuilab.com", "mosa.azhuilab.com"]) {
      for (const path of ["/releases/latest.json", "/releases/gravityport/latest.json"]) {
        const response = await fetchWorker(`https://${host}${path}?${new URLSearchParams(VALID)}`, { method: "HEAD" });
        expect(response.status, `${host}${path}`).toBe(200);
        expect(response.status >= 300 && response.status < 400).toBe(false);
      }
    }
  });
});

describe("broken STATS binding", () => {
  it("still serves the manifest when recording throws", async () => {
    await env.RELEASES.put("releases/latest.json", '{"ok":1}');
    const envOverride = testEnv({ STATS: brokenStats() });
    const response = await fetchWorker(`${BASE}/releases/latest.json?${new URLSearchParams(VALID)}`, { method: "GET" }, envOverride);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('{"ok":1}');
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
  });
});

describe("analytics day keys", () => {
  it("rolls over at Los Angeles midnight, including the UTC 07:59/08:00 winter boundary", () => {
    // PST (UTC-8): LA midnight is 08:00 UTC.
    expect(analyticsDayKey(Date.parse("2026-12-01T07:59:59Z"))).toBe("2026-11-30");
    expect(analyticsDayKey(Date.parse("2026-12-01T08:00:00Z"))).toBe("2026-12-01");
  });

  it("rolls over at 07:00 UTC in summer (PDT)", () => {
    expect(analyticsDayKey(Date.parse("2026-07-01T06:59:59Z"))).toBe("2026-06-30");
    expect(analyticsDayKey(Date.parse("2026-07-01T07:00:00Z"))).toBe("2026-07-01");
  });

  it("handles the DST spring-forward day", () => {
    // 2026-03-08 is the US DST transition; both sides of the day must land on
    // the same analytics date as local midnight would.
    expect(analyticsDayKey(Date.parse("2026-03-08T09:59:59Z"))).toBe("2026-03-08");
    expect(analyticsDayKey(Date.parse("2026-03-08T10:00:00Z"))).toBe("2026-03-08");
  });
});

it("counts an installation once, counts both PT days as active, and preserves per-day totals when details expire", async () => {
  await resetStats();
  const start = Date.parse("2026-11-27T07:59:00Z");
  const secondDay = start + 120000;
  const send = (event, t) => recordTelemetry(env.STATS, new URL(telemetryUrl("/releases/latest.json", { ...VALID, event })), t);
  await Promise.all([send("first_launch", start), send("first_launch", start)]);
  await send("daily_active", start);
  await send("first_launch", secondDay);
  await send("daily_active", secondDay);
  const before = await buildStats(env.STATS, secondDay);
  expect(before.reportedFirstLaunches).toBe(1);
  expect(before.activeInstalls7d).toBe(1);
  expect(before.userHistory).toEqual([
    { day: "2026-11-27", added: 0, active: 1 },
    { day: "2026-11-26", added: 1, active: 1 },
  ]);
  const future = secondDay + 100 * 86400000;
  await runMaintenance(env.STATS, future);
  await runMaintenance(env.STATS, future);
  const archived = await buildStats(env.STATS, future);
  expect(archived.userHistory).toEqual(before.userHistory);
  expect(archived.reportedFirstLaunches).toBe(1);
  expect(archived.activeInstalls30d).toBe(0);
  expect(await dailyRows()).toEqual([]);

  const returnedDay = analyticsDayKey(future);
  await Promise.all([send("first_launch", future), send("daily_active", future)]);
  await recordTelemetry(env.STATS, new URL(telemetryUrl("/releases/latest.json", {
    ...VALID, event: "first_launch", install_id: ID.toUpperCase(),
  })), future);
  const returned = await buildStats(env.STATS, future);
  expect(returned.userHistory).toEqual([{ day: returnedDay, added: 0, active: 1 }, ...before.userHistory]);
  expect(returned.reportedFirstLaunches).toBe(1);
  expect(returned.knownInstallationInstances).toBe(1);
  expect(returned.platformInstalls).toEqual(before.platformInstalls);
  const afterSecondExpiry = future + 100 * 86400000;
  await runMaintenance(env.STATS, afterSecondExpiry);
  const archivedAgain = await buildStats(env.STATS, afterSecondExpiry);
  expect(archivedAgain.userHistory).toEqual(returned.userHistory);
  expect(archivedAgain.reportedFirstLaunches).toBe(1);
  expect(archivedAgain.knownInstallationInstances).toBe(1);
});

it("credits a previously unseen first launch once after a legacy installation expires", async () => {
  await resetStats();
  const start = Date.parse("2026-06-01T12:00:00Z");
  await env.STATS.prepare(
    "INSERT INTO installs(install_id, first_seen_at, last_seen_at, platform, first_launch) VALUES(?, ?, ?, 'macos', 0)"
  ).bind(ID, start, start).run();
  const returned = start + 100 * 86400000;
  await runMaintenance(env.STATS, returned);
  const marker = await env.STATS.prepare("SELECT length(dedup_hash) AS bytes, first_launch FROM archived_installs").first();
  expect(marker).toEqual({ bytes: 32, first_launch: 0 });
  for (const event of ["daily_active", "first_launch", "first_launch"]) {
    await recordTelemetry(env.STATS, new URL(telemetryUrl("/releases/latest.json", { ...VALID, event })), returned);
  }
  const expectedDay = { day: analyticsDayKey(returned), added: 1, active: 1 };
  for (const now of [returned, returned + 100 * 86400000]) {
    await runMaintenance(env.STATS, now);
    const stats = await buildStats(env.STATS, now);
    expect(stats.knownInstallationInstances).toBe(1);
    expect(stats.reportedFirstLaunches).toBe(1);
    expect(stats.userHistory).toEqual([expectedDay]);
  }
});
