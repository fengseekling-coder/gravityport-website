import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { buildEnglishGuidePage, buildEnglishPage, buildEnglishPrivacyPage, loadGuideStrings, loadPrivacyStrings, loadStrings } from "./build-en-page.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(repoRoot, path), "utf8");
const SITE = "https://gravityport.azhuilab.com";
const GITHUB = "https://github.com/fengseekling-coder/gravityport";

const strings = loadStrings(read("site/strings.js"));
const privacyStrings = loadPrivacyStrings(read("site/privacy-strings.js"), strings);
const guideStrings = loadGuideStrings(read("site/guide-strings.js"), strings);
const zhHome = read("index.html");
const enHome = read("en/index.html");
const zhPrivacy = read("privacy/index.html");
const enPrivacy = read("en/privacy/index.html");
const zhGuide = read("guide/index.html");
const enGuide = read("en/guide/index.html");

function jsonLdBlocks(html) {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
}
const graphNode = (data, type) => data["@graph"].find((node) => node["@type"] === type);

test("both home pages carry exactly one JSON-LD graph with the app entity", () => {
  for (const [name, page] of [["zh", zhHome], ["en", enHome]]) {
    const blocks = jsonLdBlocks(page);
    assert.equal(blocks.length, 1, `${name}: exactly one ld+json block`);
    const data = blocks[0];
    assert.equal(data["@context"], "https://schema.org");
    const types = data["@graph"].map((node) => node["@type"]);
    for (const expected of ["Organization", "WebSite", "WebPage", "SoftwareApplication"]) {
      assert.ok(types.includes(expected), `${name}: @graph has ${expected}`);
    }
    // No rich-result bait: nothing here may be invented, and Google retired FAQ rich results.
    for (const banned of ["FAQPage", "HowTo", "BreadcrumbList", "SearchAction"]) {
      assert.ok(!types.includes(banned), `${name}: no ${banned}`);
    }
    const app = graphNode(data, "SoftwareApplication");
    assert.equal(app.offers.price, "0", `${name}: the app is free`);
    assert.equal(app.offers.priceCurrency, "USD");
    assert.match(app.operatingSystem, /macOS/);
    assert.match(app.operatingSystem, /Windows/);
    assert.deepEqual(app.sameAs, [GITHUB], `${name}: sameAs is the GitHub repo only`);
    const org = graphNode(data, "Organization");
    assert.equal(org.name, "azhuilab");
    assert.equal(org.logo, `${SITE}/apple-touch-icon.png`, `${name}: Organization has the logo`);
    assert.deepEqual(org.sameAs, [GITHUB], `${name}: Organization sameAs is the GitHub repo only`);
    assert.equal(app.screenshot, `${SITE}/assets/og/gravityport-og-1200x630.jpg`, `${name}: the app has a screenshot`);
    assert.equal(app.softwareVersion, undefined, `${name}: no softwareVersion (would go stale every release)`);
    assert.equal(app.aggregateRating, undefined, `${name}: no rating`);
    assert.equal(app.review, undefined, `${name}: no review`);
    // The licence is PolyForm Noncommercial, so the markup must not claim open source.
    const raw = JSON.stringify(data);
    assert.ok(!/open source|开源/i.test(raw), `${name}: no open-source claim`);
  }
});

test("the JSON-LD graphs describe the same entities in each page's language", () => {
  const zh = jsonLdBlocks(zhHome)[0];
  const en = jsonLdBlocks(enHome)[0];
  assert.equal(graphNode(en, "WebPage").inLanguage, "en");
  assert.equal(graphNode(zh, "WebPage").inLanguage, "zh-CN");
  // The @ids of the shared entities are identical; only the WebPage is per-page.
  for (const type of ["Organization", "WebSite", "SoftwareApplication"]) {
    assert.equal(graphNode(zh, type)["@id"], graphNode(en, type)["@id"], `${type} @id is shared`);
  }
  // Site-wide entities name the site root on both pages, so one @id never carries two urls.
  for (const type of ["Organization", "WebSite"]) {
    assert.equal(graphNode(zh, type).url, `${SITE}/`, `${type} url on the Chinese page`);
    assert.equal(graphNode(en, type).url, `${SITE}/`, `${type} url on the English page`);
  }
  assert.equal(graphNode(zh, "WebPage")["@id"], `${SITE}/#webpage`);
  assert.equal(graphNode(en, "WebPage")["@id"], `${SITE}/en/#webpage`);
  // Descriptions come from the same strings as the meta tags, so they cannot drift.
  assert.equal(graphNode(zh, "WebPage").description, strings.zh["meta.description"]);
  assert.equal(graphNode(en, "WebPage").description, strings.en["meta.description"]);
  assert.equal(graphNode(zh, "WebPage").name, strings.zh["meta.title"]);
  assert.equal(graphNode(en, "WebPage").name, strings.en["meta.title"]);
  // downloadUrl points at the on-page anchor, never at a versioned file.
  assert.equal(graphNode(zh, "SoftwareApplication").downloadUrl, `${SITE}/#download`);
  assert.equal(graphNode(en, "SoftwareApplication").downloadUrl, `${SITE}/en/#download`);
});

test("the English home page is regenerated from the same JSON-LD swap the build performs", () => {
  // Rebuilding with the swap disabled must produce a page the tests reject, so the swap
  // cannot silently disappear from the build.
  const swapped = buildEnglishPage(zhHome, strings);
  assert.match(swapped, /"inLanguage": "en"/);
  assert.doesNotMatch(swapped, /每张 AI 图/);
});

// The public pages run under the site CSP (script-src 'self', no unsafe-inline). admin/,
// browser-extension/ and domain-changed.html are separate deliverables with their own serving
// setup and predate this rule; they are not part of the site pages.
const PUBLIC_PAGES = ["index.html", "en/index.html", "privacy/index.html", "en/privacy/index.html", "guide/index.html", "en/guide/index.html", "demo/index.html"];

test("the public pages carry no inline scripts or styles beyond JSON-LD data blocks", () => {
  for (const page of PUBLIC_PAGES) {
    const html = read(page);
    for (const m of html.matchAll(/<script\b([^>]*)>/g)) {
      if (/type="application\/ld\+json"/.test(m[1])) continue; // a data block, never executed
      assert.match(m[1], /\bsrc=/, `${page}: a <script> without src: <script${m[1]}>`);
    }
    assert.doesNotMatch(html, /<style[\s>]/i, `${page}: no inline <style>`);
  }
});

test("en/privacy/index.html is up to date with privacy/index.html and the privacy strings", () => {
  assert.equal(enPrivacy, buildEnglishPrivacyPage(zhPrivacy, privacyStrings), "run: node scripts/build-en-page.mjs");
});

test("the English privacy page declares English with its own canonical and site files two levels up", () => {
  assert.match(enPrivacy, /<html lang="en" class="no-js">/);
  assert.equal(enPrivacy.match(/<title data-i18n="pp\.meta\.title">([^<]*)<\/title>/)[1], privacyStrings.en["pp.meta.title"]);
  assert.match(enPrivacy, new RegExp(`<link rel="canonical" href="${SITE}/en/privacy/" />`));
  assert.doesNotMatch(enPrivacy, /data-page-lang/, "the privacy pages switch in place and never auto-redirect");
  assert.match(enPrivacy, /src="..\/..\/site\/press\.js/);
  assert.match(enPrivacy, /href="..\/..\/assets\//);
  // Links to the home page go to the English home, not the Chinese one.
  assert.equal((enPrivacy.match(/href="\/en\/#/g) || []).length, 5);
  assert.equal((enPrivacy.match(/href="\/en\/"/g) || []).length, 2);
  assert.doesNotMatch(enPrivacy, /href="\.\.\/[#"]/);
  // Guide and Install the extension lead to the English guide.
  assert.equal((enPrivacy.match(/href="\/en\/guide\/"/g) || []).length, 2);
  assert.doesNotMatch(enPrivacy, /href="(?:\.\.\/)+guide\//);
});

test("the two privacy pages cross-link with hreflang and the sitemap lists both", () => {
  const expected = [
    ["zh-CN", `${SITE}/privacy/`],
    ["en", `${SITE}/en/privacy/`],
    ["x-default", `${SITE}/en/privacy/`],
  ];
  for (const [name, page] of [["zh", zhPrivacy], ["en", enPrivacy]]) {
    const canonical = page.match(/<link rel="canonical" href="([^"]*)" \/>/)[1];
    const alternates = [...page.matchAll(/<link rel="alternate" hreflang="([^"]*)" href="([^"]*)" \/>/g)].map((m) => [m[1], m[2]]);
    assert.deepEqual(alternates, expected, `${name}: privacy hreflang mesh`);
    const self = expected.find(([lang]) => (name === "en" ? lang === "en" : lang === "zh-CN"));
    assert.equal(canonical, self[1], `${name}: canonical is its own URL`);
  }
  const sitemap = read("sitemap.xml");
  const privacyEntries = [...sitemap.matchAll(/<url>\s*<loc>([^<]*privacy\/)<\/loc>([\s\S]*?)<\/url>/g)];
  assert.deepEqual(privacyEntries.map((m) => m[1]), [`${SITE}/privacy/`, `${SITE}/en/privacy/`], "sitemap lists both privacy pages");
  for (const entry of privacyEntries) {
    const body = entry[2];
    const alternates = [...body.matchAll(/<xhtml:link rel="alternate" hreflang="([^"]*)" href="([^"]*)" \/>/g)].map((m) => [m[1], m[2]]);
    assert.deepEqual(alternates, expected, "sitemap alternates match the HTML tags");
  }
});

test("the English privacy page keeps no Chinese beyond the language toggle", () => {
  const body = enPrivacy.slice(enPrivacy.indexOf("<body"), enPrivacy.indexOf("</body>"));
  const stripped = body.replace(/<!--[\s\S]*?-->/g, "").replace(/<script[\s\S]*?<\/script>/g, "");
  const whitelist = ['<span data-lang-option="zh">中</span>'];
  let rest = stripped;
  for (const kept of whitelist) {
    assert.ok(rest.includes(kept), `whitelisted Chinese is missing from the page: ${kept}`);
    rest = rest.split(kept).join("");
  }
  const leftover = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/.exec(rest);
  if (leftover) {
    const at = leftover.index;
    assert.fail(`unexpected CJK character ${rest[at]} remains: …${rest.slice(Math.max(0, at - 60), at + 60).replace(/\s+/g, " ")}…`);
  }
});

test("the language toggle is a real link on all six pages", () => {
  const expected = {
    "index.html": "/en/",
    "en/index.html": "/",
    "privacy/index.html": "/en/privacy/",
    "en/privacy/index.html": "/privacy/",
    "guide/index.html": "/en/guide/",
    "en/guide/index.html": "/guide/",
  };
  for (const [page, href] of Object.entries(expected)) {
    const html = read(page);
    const toggle = html.match(/<a class="lang" [^>]*>/);
    assert.ok(toggle, `${page}: the language toggle is an <a>`);
    assert.ok(toggle[0].includes(`href="${href}" data-lang-toggle`), `${page}: the toggle links to ${href}`);
    assert.match(toggle[0], /aria-label=/, `${page}: the toggle keeps its aria-label`);
    assert.doesNotMatch(html, /<button[^>]*data-lang-toggle/, `${page}: no button toggle remains`);
  }
});

test("the Windows download line matches the strings and what the runtime shows", () => {
  // Since 0.3.4 the Windows release is an installer, so the feed links a .exe and the page
  // script rewrites the line to download.win.detailInstaller. The static line and the fallback
  // key must all say installer, or the raw HTML would disagree with what users see.
  for (const lang of ["zh", "en"]) {
    assert.equal(strings[lang]["download.win.detail"], strings[lang]["download.win.detailInstaller"]);
    assert.ok(!/zip/i.test(strings[lang]["download.win.detail"]));
  }
  assert.equal(strings.zh["download.win.detail"], "x64 · 安装程序");
  assert.equal(strings.en["download.win.detail"], "x64 · installer");
  assert.match(zhHome, /<p data-i18n="download\.win\.detail" data-windows-detail>x64 · 安装程序<\/p>/);
  assert.match(enHome, /<p data-i18n="download\.win\.detail" data-windows-detail>x64 · installer<\/p>/);
  assert.doesNotMatch(zhHome, /便携 ZIP/);
  assert.doesNotMatch(enHome, /portable ZIP/);
});

test("the English home page links the privacy pages inside /en/", () => {
  assert.match(enHome, /href="privacy\/"/);
  assert.doesNotMatch(enHome, /href="\.\.\/privacy\//, "the English home must not link the Chinese privacy page");
});

// ---- The extension install guide (/guide/, /en/guide/) ----
// The browser extension ships with the App only (2026-11-28); this page is its install guide.

test("en/guide/index.html is up to date with guide/index.html and the guide strings", () => {
  assert.equal(enGuide, buildEnglishGuidePage(zhGuide, guideStrings), "run: node scripts/build-en-page.mjs");
});

test("the guide pages share one set of keys, and the Chinese fallback text equals the zh strings", () => {
  const zhKeys = Object.keys(guideStrings.zh).filter((key) => key.startsWith("gd."));
  const enKeys = Object.keys(guideStrings.en).filter((key) => key.startsWith("gd."));
  assert.deepEqual(enKeys.sort(), zhKeys.sort(), "every guide key has both languages");
  for (const m of zhGuide.matchAll(/<(\w+)[^>]*\sdata-i18n="(gd\.[^"]+)"[^>]*>([^<]*)<\/\1>/g)) {
    const text = m[3].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
    assert.equal(text, guideStrings.zh[m[2]], `${m[2]}: the HTML fallback matches the zh string`);
  }
});

test("the English guide page declares English with its own canonical and site files two levels up", () => {
  assert.match(enGuide, /<html lang="en" class="no-js">/);
  assert.equal(enGuide.match(/<title data-i18n="gd\.meta\.title">([^<]*)<\/title>/)[1], guideStrings.en["gd.meta.title"]);
  assert.match(enGuide, new RegExp(`<link rel="canonical" href="${SITE}/en/guide/" />`));
  assert.doesNotMatch(enGuide, /data-page-lang/, "the guide pages switch in place and never auto-redirect");
  assert.match(enGuide, /src="..\/..\/site\/guide-strings\.js/);
  assert.match(enGuide, /href="..\/..\/site\/press\.css/);
  assert.equal((enGuide.match(/href="\/en\/#/g) || []).length, 5);
  assert.equal((enGuide.match(/href="\/en\/"/g) || []).length, 2);
  assert.equal((enGuide.match(/href="\/en\/privacy\/"/g) || []).length, 2);
  assert.doesNotMatch(enGuide, /href="\.\.\/[#"]/);
});

test("the two guide pages cross-link with hreflang and the sitemap lists both", () => {
  const expected = [
    ["zh-CN", `${SITE}/guide/`],
    ["en", `${SITE}/en/guide/`],
    ["x-default", `${SITE}/en/guide/`],
  ];
  for (const [name, page] of [["zh", zhGuide], ["en", enGuide]]) {
    const canonical = page.match(/<link rel="canonical" href="([^"]*)" \/>/)[1];
    const alternates = [...page.matchAll(/<link rel="alternate" hreflang="([^"]*)" href="([^"]*)" \/>/g)].map((m) => [m[1], m[2]]);
    assert.deepEqual(alternates, expected, `${name}: guide hreflang mesh`);
    const self = expected.find(([lang]) => (name === "en" ? lang === "en" : lang === "zh-CN"));
    assert.equal(canonical, self[1], `${name}: canonical is its own URL`);
    assert.doesNotMatch(page, /name="robots" content="noindex"/, `${name}: the guide is indexable`);
  }
  const sitemap = read("sitemap.xml");
  const guideEntries = [...sitemap.matchAll(/<url>\s*<loc>([^<]*guide\/)<\/loc>([\s\S]*?)<\/url>/g)];
  assert.deepEqual(guideEntries.map((m) => m[1]), [`${SITE}/guide/`, `${SITE}/en/guide/`], "sitemap lists both guide pages");
  for (const entry of guideEntries) {
    const alternates = [...entry[2].matchAll(/<xhtml:link rel="alternate" hreflang="([^"]*)" href="([^"]*)" \/>/g)].map((m) => [m[1], m[2]]);
    assert.deepEqual(alternates, expected, "sitemap alternates match the HTML tags");
  }
});

test("the English guide page keeps no Chinese beyond the language toggle", () => {
  const body = enGuide.slice(enGuide.indexOf("<body"), enGuide.indexOf("</body>"));
  const rest = body.replace(/<!--[\s\S]*?-->/g, "").replace(/<script[\s\S]*?<\/script>/g, "").split('<span data-lang-option="zh">中</span>').join("");
  const leftover = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/.exec(rest);
  if (leftover) {
    const at = leftover.index;
    assert.fail(`unexpected CJK character ${rest[at]} remains: …${rest.slice(Math.max(0, at - 60), at + 60).replace(/\s+/g, " ")}…`);
  }
});

test("every way to the extension install instructions leads to the guide page", () => {
  // Home: nav Guide, the download card, the first-run line, the install sheet and the footer.
  assert.equal((zhHome.match(/href="\.\/guide\/"/g) || []).length, 5);
  assert.equal((enHome.match(/href="guide\/"/g) || []).length, 5);
  assert.doesNotMatch(zhHome, /href="#install"/, "nothing on the home page still jumps to the install sheet");
  assert.doesNotMatch(enHome, /href="\.\.\/guide\//, "the English home must not link the Chinese guide");
  for (const [name, page] of [["privacy", zhPrivacy], ["guide", zhGuide]]) {
    assert.doesNotMatch(page, /href="\.\.\/#install"/, `${name}: nav and footer lead to the guide page`);
  }
  // The download card links the guide instead of a package.
  assert.match(zhHome, /<a class="btn-line" href="\.\/guide\/">/);
  assert.doesNotMatch(zhHome, /data-download="extension"/);
});
