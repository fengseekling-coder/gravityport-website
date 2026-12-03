import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { env, resetStats, BROWSER_USER_AGENT } from "./helpers.js";
import { githubAcquisition, snapshotGithub } from "../src/acquisition.js";
import { recordDownload } from "../src/downloads.js";
import { buildStats } from "../src/stats.js";
import { recentDayKeys } from "../src/util.js";
import { periodReleaseCounts } from "../../../admin/acquisition.js";

const now = Date.parse("2026-12-03T13:00:00Z");
const name = "GravityPort-win32-x64-0.3.19.exe";
const published = "2026-11-25T20:00:00Z";
const githubRows = [{
  tag_name: "v0.3.19", published_at: published, assets: [
    { id: 1, name, download_count: 8, created_at: published },
    { id: 2, name: name.replace(".exe", ".zip"), download_count: 30, created_at: published },
  ],
}];
beforeEach(resetStats);
afterEach(() => vi.unstubAllGlobals());

it("separates installer tags, recognized sites and unknown downloads; deduplicates launches across days", async () => {
  for (const query of ["?ref=Demo.Link", "?via=x", "", "?via=unknown.example"]) {
    await recordDownload(env.STATS, name, new URL("https://example.org/downloads/" + name + query), now, BROWSER_USER_AGENT);
  }
  await recordDownload(env.STATS, name.replace(".exe", ".zip"), new URL("https://example.org/?ref=update"), now, BROWSER_USER_AGENT);
  await env.STATS.prepare("INSERT INTO counters VALUES ('2026-11-20','page_referrer','example.org',15)").run();
  await env.STATS.prepare("INSERT INTO counters VALUES ('2026-12-02','download_file',?,3)").bind(name).run();
  await env.STATS.prepare("INSERT INTO daily_active VALUES ('2026-12-02','a',1),('2026-12-03','a',1)").run();
  const { week, month } = (await buildStats(env.STATS, now)).acquisition;
  expect(week.firstInstalls).toBe(1);
  expect(week.installers).toBe(7);
  expect(week.installerSources).toEqual({ "tag:demolink": 1, "site:x": 1, unknown: 2 });
  expect(week.referrers).toEqual({});
  expect(month.referrers).toEqual({ "example.org": 15 });
});

it("snapshots once at Pacific midnight, preserves the opening count on retry and separates cumulative and period requests", async () => {
  const fetch = vi.fn(() => Promise.resolve(Response.json(githubRows)));
  vi.stubGlobal("fetch", fetch);
  const midnight = Date.parse("2026-11-27T08:00:00Z");
  await snapshotGithub(env.STATS, midnight - 3600000, midnight - 3600000);
  expect(fetch).not.toHaveBeenCalled();
  await snapshotGithub(env.STATS, midnight, midnight);
  fetch.mockImplementation(() => Promise.resolve(Response.json([{ ...githubRows[0], assets: [{
    ...githubRows[0].assets[0], download_count: 14,
  }] }])));
  await snapshotGithub(env.STATS, midnight, midnight);
  const { week } = (await buildStats(env.STATS, now)).acquisition;
  expect(week.githubOpening).toEqual({ 1: 8 });
  const result = await githubAcquisition();
  expect(result.trafficStatus).toBe("unconfigured");
  expect(result.releases[0].files).toHaveLength(1);
  const files = [...result.releases[0].files, { id: "3", requests: 5, createdDay: "2026-11-28" },
    { id: "4", requests: 99, createdDay: "2026-11-14" }];
  expect(periodReleaseCounts(files, week)).toEqual({ known: 11, missing: 1 });
});

it("keeps GitHub Traffic failures independent of public downloads and sends authorization only to traffic", async () => {
  vi.stubGlobal("fetch", async (url, init) => {
    if (url.includes("/traffic/")) {
      expect(init.headers.Authorization).toBe("Bearer test-only");
      return new Response(null, { status: 403 });
    }
    expect(init.headers.Authorization).toBeUndefined();
    return Response.json(githubRows);
  });
  const result = await githubAcquisition("test-only");
  expect(result.trafficStatus).toBe("unavailable");
  expect(result.referrers).toBeNull();
  expect(result.releases[0].files[0].requests).toBe(8);
});

it("keeps the PT calendar day following the spring DST transition", () => {
  expect(recentDayKeys(Date.parse("2026-03-09T07:30:00Z"), 3)).toEqual(["2026-03-07","2026-03-08","2026-03-09"]);
});
