import assert from "node:assert/strict";
import test from "node:test";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkSiteConsistency, main, prepareSiteRelease } from "./site-release-prepare.mjs";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

// The fixture pins its own release state (9.9.1, tag 20260101) by running
// the real script once on the copied files, so nothing here depends on which
// version the repo currently carries — that changes on every release.
const FIXED = { app: "9.9.1", nextApp: "9.9.2", tag: "20260101" };
const FIXTURE_FILES = ["site-config.js", "index.html", "en/index.html", "site/strings.js"];

function snapshot(root) {
  const files = {};
  const walk = (rel) => {
    for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(child);
      else files[child] = readFileSync(join(root, child));
    }
  };
  walk("");
  return files;
}

function editFixture(root, rel, edit) {
  const path = join(root, rel);
  const before = readFileSync(path, "utf8");
  const after = edit(before);
  assert.notEqual(after, before, `fixture edit on ${rel} must change the text`);
  writeFileSync(path, after);
}

function makeFixture(t) {
  const root = mkdtempSync(join(tmpdir(), "gp-446-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const rel of FIXTURE_FILES) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    copyFileSync(join(REPO_ROOT, rel), join(root, rel));
  }
  // Pin the whole tree to the fixed state with one real run.
  prepareSiteRelease({ root, app: FIXED.app, tag: FIXED.tag });
  assert.equal(checkSiteConsistency({ root }).problems.length, 0, "fixture must start consistent");
  return root;
}

test("--app：三段 App 版本、url 和两个首页缓存号改齐", (t) => {
  const root = makeFixture(t);
  const { wroteFiles } = prepareSiteRelease({ root, app: FIXED.nextApp, tag: "20260102" });

  const config = readFileSync(join(root, "site-config.js"), "utf8");
  assert.equal(config.split(`version: "v${FIXED.nextApp}",`).length - 1, 3);
  assert.ok(config.includes(`./downloads/GravityPort-darwin-arm64-${FIXED.nextApp}.dmg`));
  assert.ok(config.includes(`./downloads/GravityPort-darwin-x64-${FIXED.nextApp}.dmg`));
  assert.ok(config.includes(`./downloads/GravityPort-win32-x64-${FIXED.nextApp}.exe`));
  // The extension ships inside the App only; the site config carries no extension section.
  assert.ok(!/\n  extension: \{/.test(config));
  assert.ok(!config.includes("Web-Capture"));
  assert.equal(readFileSync(join(root, "index.html"), "utf8").includes(`site-config.js?v=20260102-rel-${FIXED.nextApp}`), true);
  assert.equal(readFileSync(join(root, "en/index.html"), "utf8").includes(`site-config.js?v=20260102-rel-${FIXED.nextApp}`), true);
  assert.deepEqual(wroteFiles, ["site-config.js", "index.html", "en/index.html"]);
});

test("版本降级被拒绝，所有文件逐字节不变", (t) => {
  const root = makeFixture(t);
  const before = snapshot(root);
  assert.throws(() => prepareSiteRelease({ root, app: "9.9.0", tag: FIXED.tag }), /拒绝降级/);
  assert.deepEqual(snapshot(root), before);
});

test("en/index.html 缓存号行找不到时拒绝，其余文件也不变", (t) => {
  const root = makeFixture(t);
  editFixture(root, "en/index.html", (text) => text.replace(/\n[^\n]*site-config\.js\?v=[^\n]*/, ""));
  const before = snapshot(root);
  assert.throws(() => prepareSiteRelease({ root, app: FIXED.nextApp, tag: FIXED.tag }), /en\/index\.html: 预期恰好 1 处 site-config 缓存号，找到 0 处/);
  assert.deepEqual(snapshot(root), before);
});

test("同一参数跑两次结果相同", (t) => {
  const root = makeFixture(t);
  const args = { root, app: FIXED.nextApp, tag: "20260102" };
  prepareSiteRelease(args);
  const afterFirst = snapshot(root);
  prepareSiteRelease(args);
  assert.deepEqual(snapshot(root), afterFirst);
});

test("不给 --tag 时用美国太平洋时间的当天日期", (t) => {
  const root = makeFixture(t);
  prepareSiteRelease({ root, app: FIXED.nextApp });
  const index = readFileSync(join(root, "index.html"), "utf8");
  assert.match(index, /site-config\.js\?v=\d{8}-rel-9\.9\.2/);
});

test("--app / --tag 格式不对都拒绝", (t) => {
  const root = makeFixture(t);
  assert.throws(() => prepareSiteRelease({ root, app: "v0.3.16" }), /--app 版本号格式不对/);
  assert.throws(() => prepareSiteRelease({ root, app: "abc" }), /--app 版本号格式不对/);
  assert.throws(() => prepareSiteRelease({ root, app: FIXED.nextApp, tag: "2026112" }), /--tag 格式不对/);
});

test("--check 对一致的夹具通过", (t) => {
  const root = makeFixture(t);
  assert.deepEqual(checkSiteConsistency({ root }).problems, []);
});

test("--check：三段 App 版本不一致", (t) => {
  const root = makeFixture(t);
  editFixture(root, "site-config.js", (text) => text.replace(/(  windows: \{[\s\S]*?    version: ")v9\.9\.1(")/, "$1v9.8.0$2"));
  assert.ok(checkSiteConsistency({ root }).problems.some((problem) => /三段 App 版本不一致/.test(problem.message)));
});

test("--check：url 里的版本和 version 不一致", (t) => {
  const root = makeFixture(t);
  editFixture(root, "site-config.js", (text) => text.replace("GravityPort-darwin-arm64-9.9.1.dmg", "GravityPort-darwin-arm64-9.8.0.dmg"));
  assert.ok(checkSiteConsistency({ root }).problems.some((problem) => /mac\.url 里的版本（9\.8\.0）和 version（9\.9\.1）不一致/.test(problem.message)));
});

test("--check：两个首页的缓存号不一致", (t) => {
  const root = makeFixture(t);
  editFixture(root, "index.html", (text) => text.replace(`${FIXED.tag}-rel-${FIXED.app}`, "20260101-rel-9.8.9"));
  assert.ok(checkSiteConsistency({ root }).problems.some((problem) => /两个首页的缓存号不一致/.test(problem.message)));
});

test("--check：缓存号不以 -rel-<App 版本> 结尾", (t) => {
  const root = makeFixture(t);
  for (const rel of ["index.html", "en/index.html"]) {
    editFixture(root, rel, (text) => text.replace(`${FIXED.tag}-rel-${FIXED.app}`, "20260101-rel-9.8.9"));
  }
  assert.ok(checkSiteConsistency({ root }).problems.some((problem) => /不以 -rel-9\.9\.1 结尾/.test(problem.message)));
});

test("--check 对仓库真文件通过（手改漏一处 CI 就红）", () => {
  const { problems, cacheTagBase } = checkSiteConsistency({ root: REPO_ROOT });
  assert.deepEqual(problems, []);
  // CI fetches origin/main before the tests, so the cache-tag check must really
  // run there instead of skipping (see .github/workflows/deploy.yml).
  if (process.env.CI) assert.ok(cacheTagBase, "CI 里取不到 origin/main，缓存号检查没跑");
});

test("CLI 退出码：一致 0、不一致 1、用法错误 2", (t) => {
  const root = makeFixture(t);
  assert.equal(main(["--check", "--root", root]), 0);
  editFixture(root, "index.html", (text) => text.replace(`${FIXED.tag}-rel-${FIXED.app}`, "20260101-rel-9.8.9"));
  assert.equal(main(["--check", "--root", root]), 1);
  assert.equal(main([]), 2);
  assert.equal(main(["--check", "--app", "1.0.0"]), 2);
  // The browser extension ships inside the App only (2026-11-28): --extension is refused.
  assert.equal(main(["--app", FIXED.nextApp, "--extension", "0.15.53", "--root", root]), 2);
});

test("CLI 改版：退出 0 且文件真的改了；降级退出 1", (t) => {
  const root = makeFixture(t);
  assert.equal(main(["--app", "9.9.0", "--root", root]), 1);
  assert.equal(main(["--app", FIXED.nextApp, "--tag", "20260102", "--root", root]), 0);
  assert.ok(readFileSync(join(root, "index.html"), "utf8").includes(`site-config.js?v=20260102-rel-${FIXED.nextApp}`));
});
