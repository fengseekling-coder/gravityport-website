// /downloads/* handler: streams release packages out of R2 with single-range
// support and counts one download per file request: full GETs and ranged
// requests whose range starts at 0 (the first segment). HEAD requests,
// failures and continuation segments (range start > 0, issued by resume and
// multi-connection downloaders) are never counted.

import { objectKeyFromPath } from "./keys.js";
import { applySecurityHeaders, methodNotAllowedResponse, notFoundResponse } from "./headers.js";
import { ifNoneMatchSatisfied } from "./conditional.js";
import { analyticsDayKey } from "./util.js";
import { classifyDownload, counterUpsert } from "./counters.js";
import { isBotUserAgent } from "./bots.js";

const CACHE_CONTROL = "public, max-age=86400, must-revalidate";

/**
 * Parse a single-range Range header. Returns null when the header should be
 * ignored (absent, wrong unit, malformed, multi-range or an invalid spec
 * where last < first — RFC 7233 says such headers are ignored), "unsat" when
 * it is a valid but unsatisfiable range, or {start, end} otherwise.
 * @param {string | null} header
 * @param {number} size
 * @returns {{start: number, end: number} | "unsat" | null}
 */
export function parseRange(header, size) {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === "" && match[2] === "")) return null;
  if (match[1] !== "") {
    const start = Number(match[1]);
    if (start >= size) return "unsat";
    if (match[2] !== "") {
      const end = Number(match[2]);
      if (end < start) return null;
      return { start, end: Math.min(end, size - 1) };
    }
    return { start, end: size - 1 };
  }
  const suffix = Number(match[2]);
  if (suffix <= 0 || size === 0) return "unsat";
  return { start: Math.max(0, size - suffix), end: size - 1 };
}

/**
 * Content-Type for a download, following the nginx mapping.
 * @param {string} key
 * @returns {string}
 */
function downloadContentType(key) {
  const name = key.toLowerCase();
  if (name.endsWith(".dmg")) return "application/x-apple-diskimage";
  if (name.endsWith(".zip")) return "application/zip";
  return "application/octet-stream";
}

/**
 * Record one successful download. Fire-and-forget and best effort: recording
 * failures must never affect the download response.
 * @param {StatsDb} env STATS binding.
 * @param {string} key R2 object key actually served.
 * @param {URL} url Request URL (for the ref channel).
 * @param {number} nowMs Request time, epoch milliseconds.
 * @returns {Promise<void>}
 */
export async function recordDownload(env, key, url, nowMs, userAgent = null) {
  const file = key.split("/").pop() || "unknown";
  if (isBotUserAgent(userAgent)) {
    // Crawlers, link previews and scanners still get the file, but only the
    // bot_download counter moves. Neither IP nor user agent is stored.
    try {
      await counterUpsert(env, analyticsDayKey(nowMs), "bot_download", file, 1).run();
    } catch {
      // Recording must never break the response.
    }
    return;
  }
  // Same channel rule as report-usage.mjs: any non-empty ?ref= counts as-is,
  // everything else (including an empty value) counts as "direct".
  const ref = url.searchParams.get("ref") || "direct";
  const day = analyticsDayKey(nowMs);
  try {
    const statements = [
      counterUpsert(env, day, "download_file", file, 1),
      counterUpsert(env, day, "download_ref", ref, 1),
    ];
    if (classifyDownload(file) === "desktop") {
      const tag = url.searchParams.get("ref");
      const via = url.searchParams.get("via");
      let source = "unknown";
      if (tag) source = "tag:" + (tag.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 32) || "other");
      else if (["github", "x", "google", "bing", "reddit", "bilibili", "sspai", "xiaohongshu"].includes(via)) source = "site:" + via;
      statements.push(counterUpsert(env, day, "desktop_ref", source, 1));
    }
    await env.batch(statements);
  } catch {
    // Recording must never break the response.
  }
}

/**
 * Serve a download object from R2.
 * @param {Request} request
 * @param {{RELEASES: R2BucketLike, STATS?: StatsDb}} env
 * @param {URL} url
 * @param {{waitUntil?: (promise: Promise<unknown>) => void} | undefined} ctx
 * @returns {Promise<Response>}
 */
export async function serveDownload(request, env, url, ctx) {
  if (request.method !== "GET" && request.method !== "HEAD") return methodNotAllowedResponse();
  const key = objectKeyFromPath(url.pathname);
  if (!key) return notFoundResponse();

  const object = await env.RELEASES.head(key);
  if (!object) return notFoundResponse();
  const size = object.size;
  const etag = object.httpEtag;

  if (ifNoneMatchSatisfied(request.headers.get("if-none-match"), etag)) {
    const headers = new Headers();
    if (etag) headers.set("etag", etag);
    headers.set("cache-control", CACHE_CONTROL);
    headers.set("accept-ranges", "bytes");
    applySecurityHeaders(headers);
    return new Response(null, { status: 304, headers });
  }

  const baseHeaders = () => {
    const headers = new Headers();
    headers.set("content-type", downloadContentType(key));
    headers.set("content-disposition", "attachment");
    headers.set("cache-control", CACHE_CONTROL);
    headers.set("accept-ranges", "bytes");
    if (etag) headers.set("etag", etag);
    if (object.uploaded) headers.set("last-modified", new Date(object.uploaded).toUTCString());
    applySecurityHeaders(headers);
    return headers;
  };

  if (request.method === "HEAD") {
    const headers = baseHeaders();
    headers.set("content-length", String(size));
    return new Response(null, { status: 200, headers });
  }

  const range = parseRange(request.headers.get("range"), size);
  if (range === "unsat") {
    const headers = baseHeaders();
    headers.set("content-range", `bytes */${size}`);
    headers.set("content-length", "0");
    return new Response(null, { status: 416, headers });
  }

  if (range) {
    const length = range.end - range.start + 1;
    const ranged = await env.RELEASES.get(key, { range: { offset: range.start, length } });
    if (!ranged) return notFoundResponse();
    const headers = baseHeaders();
    headers.set("content-range", `bytes ${range.start}-${range.end}/${size}`);
    headers.set("content-length", String(length));
    // Only the first segment counts; resume/multi-connection segments would
    // otherwise inflate one real download into several.
    if (range.start === 0 && ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(recordDownload(env.STATS, key, url, Date.now(), request.headers.get("user-agent")));
    return new Response(ranged.body, { status: 206, headers });
  }

  const full = await env.RELEASES.get(key);
  if (!full) return notFoundResponse();
  const headers = baseHeaders();
  headers.set("content-length", String(size));
  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(recordDownload(env.STATS, key, url, Date.now(), request.headers.get("user-agent")));
  return new Response(full.body, { status: 200, headers });
}
