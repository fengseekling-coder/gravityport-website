#!/usr/bin/env node
// Submits every URL in sitemap.xml to IndexNow (Bing, Yandex, Naver, Seznam)
// after a production Pages deploy. The verification file at the site root holds
// the public IndexNow host key (public by protocol design, not a secret).
//
//   node scripts/notify-indexnow.mjs --dry-run
//   node scripts/notify-indexnow.mjs
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const SITE_HOST = "gravityport.azhuilab.com";
export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
export const INDEXNOW_PUBLIC_FILE = "d4f8a2c91b7e4053a6c19e82f03b5d4a.txt";

const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function extractSitemapUrls(sitemapXml) {
  return [...sitemapXml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
}

export function buildIndexNowPayload({ root = defaultRoot } = {}) {
  const expectedKey = INDEXNOW_PUBLIC_FILE.replace(/\.txt$/, "");
  const fileKey = readFileSync(join(root, INDEXNOW_PUBLIC_FILE), "utf8").trim();
  if (!/^[a-f0-9]{32}$/.test(fileKey) || fileKey !== expectedKey) {
    throw new Error(`${INDEXNOW_PUBLIC_FILE} must contain its exact 32-char lowercase hex filename`);
  }
  const urlList = extractSitemapUrls(readFileSync(join(root, "sitemap.xml"), "utf8"));
  if (urlList.length === 0) throw new Error("sitemap.xml contains no <loc> entries");
  for (const url of urlList) {
    const parsed = new URL(url);
    if (parsed.hostname !== SITE_HOST) {
      throw new Error(`unexpected sitemap host ${parsed.hostname} in ${url}`);
    }
  }
  return {
    host: SITE_HOST,
    key: fileKey,
    keyLocation: `https://${SITE_HOST}/${INDEXNOW_PUBLIC_FILE}`,
    urlList,
  };
}

export async function notifyIndexNow({ root = defaultRoot, dryRun = false, fetchImpl = fetch } = {}) {
  const payload = buildIndexNowPayload({ root });
  if (dryRun) return { dryRun: true, status: 0, payload };
  const response = await fetchImpl(INDEXNOW_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(payload),
  });
  const body = await response.text();
  if (response.status !== 200 && response.status !== 202) {
    throw new Error(`IndexNow rejected submission (${response.status}): ${body.slice(0, 300)}`);
  }
  return { dryRun: false, status: response.status, payload, body };
}

async function main(argv) {
  const dryRun = argv.includes("--dry-run");
  const result = await notifyIndexNow({ dryRun });
  if (dryRun) {
    console.log(JSON.stringify(result.payload, null, 2));
    return 0;
  }
  console.log(`IndexNow accepted ${result.payload.urlList.length} URLs (HTTP ${result.status}).`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (error) => {
      console.error(`notify-indexnow: ${error.message}`);
      process.exitCode = 1;
    },
  );
}
