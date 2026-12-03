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
    // Construct a native workerd Request so unsupported fetch options fail here.
    const request = new Request(url, init);
    expect(request.redirect).toBe("manual");
    if (url.includes("/traffic/")) {
      expect(request.headers.get("Authorization")).toBe("Bearer test-only");
      return Response.redirect("https://example.org/redirected", 302);
    }
    expect(request.headers.has("Authorization")).toBe(false);
    return Response.json(githubRows);
  });
  const result = await githubAcquisition("test-only");
  expect(result.trafficStatus).toBe("unavailable");
  expect(result.referrers).toBeNull();
  expect(result.releases[0].files[0].requests).toBe(8);
  expect(result.installerRequests).toBe(8);
});

it("counts installers across all public stable releases and pages while showing the latest five", async () => {
  const stable = Array.from({ length: 7 }, (_, i) => ({
    ...githubRows[0], tag_name: "v" + i, published_at: `2026-11-0${i + 1}T20:00:00Z`,
    assets: [{ ...githubRows[0].assets[0], id: 100 + i, download_count: i + 1 }, githubRows[0].assets[1]],
  }));
  const first = [...stable.slice(2), { ...stable[0], tag_name: "draft", draft: true }];
  const second = [...stable.slice(0, 3), { ...stable[0], tag_name: "preview", prerelease: true }];
  vi.stubGlobal("fetch", async (url) => url.endsWith("&page=2") ? Response.json(second) :
    Response.json(first, { headers: { Link: '<https://api.github.com/next>; rel="next"' } }));
  const result = await githubAcquisition();
  expect(result.releases.map((r) => r.tag)).toEqual(["v6", "v5", "v4", "v3", "v2"]);
  expect(result.installerRequests).toBe(28);
});

it("keeps recent downloads on a later page failure without reporting a partial total as complete", async () => {
  vi.stubGlobal("fetch", async (url) => url.endsWith("&page=2") ? new Response(null, { status: 503 }) :
    Response.json(githubRows, { headers: { Link: '<https://api.github.com/next>; rel="next"' } }));
  const result = await githubAcquisition();
  expect(result.installerRequests).toBeNull();
  expect(result.releases[0].files[0].requests).toBe(8);
});

it("distinguishes zero GitHub downloads from unavailable downloads while keeping referrals independent", async () => {
  vi.stubGlobal("fetch", async () => Response.json([]));
  expect((await githubAcquisition()).installerRequests).toBe(0);
  vi.stubGlobal("fetch", async (url) => url.includes("/traffic/") ? Response.json([]) : new Response(null, { status: 503 }));
  const result = await githubAcquisition("test-only");
  expect(result.installerRequests).toBeNull();
  expect(result.trafficStatus).toBe("ok");
});

it("keeps the PT calendar day following the spring DST transition", () => {
  expect(recentDayKeys(Date.parse("2026-03-09T07:30:00Z"), 3)).toEqual(["2026-03-07","2026-03-08","2026-03-09"]);
});
