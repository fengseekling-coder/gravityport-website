import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  buildIndexNowPayload,
  extractSitemapUrls,
  INDEXNOW_ENDPOINT,
  INDEXNOW_PUBLIC_FILE,
  notifyIndexNow,
  SITE_HOST,
} from "./notify-indexnow.mjs";

const tempDirs = [];
test.after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

test("extractSitemapUrls reads every <loc> in order", () => {
  const urls = extractSitemapUrls("<urlset><url><loc>https://a.test/</loc></url><url><loc>https://a.test/en/</loc></url></urlset>");
  assert.deepEqual(urls, ["https://a.test/", "https://a.test/en/"]);
});

test("buildIndexNowPayload builds a valid submission from the real repository", () => {
  const payload = buildIndexNowPayload();
  assert.equal(payload.host, SITE_HOST);
  assert.equal(`${payload.key}.txt`, INDEXNOW_PUBLIC_FILE);
  assert.equal(payload.keyLocation, `https://${SITE_HOST}/${INDEXNOW_PUBLIC_FILE}`);
  assert.equal(payload.urlList.length, 10);
  assert.ok(payload.urlList.includes(`https://${SITE_HOST}/mcp/`));
  assert.ok(payload.urlList.includes(`https://${SITE_HOST}/en/mcp/`));
  assert.ok(payload.urlList.includes(`https://${SITE_HOST}/faq/`));
  assert.ok(payload.urlList.includes(`https://${SITE_HOST}/en/faq/`));
});

test("buildIndexNowPayload rejects mismatched key content or foreign sitemap hosts", () => {
  const dir = mkdtempSync(join(tmpdir(), "gp-indexnow-"));
  tempDirs.push(dir);
  writeFileSync(join(dir, INDEXNOW_PUBLIC_FILE), "wrong-key\n");
  writeFileSync(join(dir, "sitemap.xml"), `<urlset><url><loc>https://${SITE_HOST}/</loc></url></urlset>`);
  assert.throws(() => buildIndexNowPayload({ root: dir }), /exact 32-char lowercase hex/);

  writeFileSync(join(dir, INDEXNOW_PUBLIC_FILE), `${INDEXNOW_PUBLIC_FILE.replace(/\.txt$/, "")}\n`);
  writeFileSync(join(dir, "sitemap.xml"), "<urlset><url><loc>https://evil.example/</loc></url></urlset>");
  assert.throws(() => buildIndexNowPayload({ root: dir }), /unexpected sitemap host/);
});

test("notifyIndexNow supports dry-run and handles 200/202 vs errors", async () => {
  const dry = await notifyIndexNow({ dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.payload.urlList.length, 10);

  let called = null;
  const ok = await notifyIndexNow({
    fetchImpl: async (url, init) => {
      called = { url, init };
      return { status: 202, text: async () => "" };
    },
  });
  assert.equal(ok.status, 202);
  assert.equal(called.url, INDEXNOW_ENDPOINT);
  assert.equal(called.init.method, "POST");
  assert.deepEqual(JSON.parse(called.init.body), ok.payload);

  await assert.rejects(
    () => notifyIndexNow({ fetchImpl: async () => ({ status: 422, text: async () => "invalid key" }) }),
    /rejected submission \(422\)/,
  );
});
