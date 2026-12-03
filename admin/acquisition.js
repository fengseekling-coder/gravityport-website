import { rankRowsWithOther } from "./rank.js";

const $ = (id) => document.getElementById(id);
const number = new Intl.NumberFormat("zh-CN");
const regions = new Intl.DisplayNames(["zh-CN"], { type: "region" });
const labels = new Map(Object.entries({
  "github.com": "GitHub", github: "GitHub", x: "X", "t.co": "X 短链接", "x.com": "X",
  other: "其他（未细分）", google: "Google", bing: "必应", reddit: "Reddit", sspai: "少数派", bilibili: "哔哩哔哩",
  xiaohongshu: "小红书", registry: "MCP 注册目录", phone: "手机转到电脑",
}));
const label = (key) => labels.get(key) || key;
const entries = (object) => Object.entries(object).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
const total = (values) => values.reduce((sum, value) => sum + value, 0);

function showList(id, items, unit, empty = "本期暂无记录") {
  const list = $(id);
  list.replaceChildren();
  if (!items.length) {
    list.textContent = empty;
    return;
  }
  const rows = rankRowsWithOther(items, id === "repoSources" ? 10 : 8);
  const max = Math.max(1, ...rows.map(([, count]) => count));
  for (const [key, count] of rows) {
    const row = document.createElement("div");
    const name = document.createElement("span");
    name.textContent = key;
    const value = document.createElement("strong");
    value.textContent = number.format(count) + " " + unit;
    const track = document.createElement("div");
    track.className = "rank-track";
    track.setAttribute("aria-hidden", "true");
    const bar = document.createElement("i");
    bar.style.width = (count / max * 100) + "%";
    track.append(bar);
    row.append(name, value, track);
    list.append(row);
  }
}

function installerLabel(key) {
  if (key.startsWith("tag:")) return "推广链接 · " + label(key.slice(4));
  if (key.startsWith("site:")) return "来源网站 · " + label(key.slice(5));
  return "未识别来源";
}

export function renderSiteSources(period) {
  if (!period) {
    $("sourceDates").textContent = "当前统计服务尚未提供来源明细";
    for (const id of ["visitSummary", "installerSummary", "launchAttribution"]) $(id).textContent = "当前统计周期暂无明细";
    for (const id of ["visitSources", "installerSources", "visitTags", "visitCountries", "visitUnknown", "installerUnknown"]) $(id).replaceChildren();
    return;
  }
  $("sourceDates").textContent = `${period.start} 至 ${period.end} · 太平洋时间，含今日截至刷新时的数据`;
  const external = entries(period.referrers).filter(([key]) => !["internal", "direct", "other"].includes(key));
  const visits = total(Object.values(period.referrers));
  $("visitSummary").textContent = `共 ${number.format(visits)} 次访问，其中 ${number.format(total(external.map(([, n]) => n)))} 次有外部来源网站。`;
  showList("visitSources", external.map(([key, n]) => [label(key), n]), "次", "本期尚无可识别的外部网站");
  const unclassified = period.referrers.other || 0;
  $("visitUnknown").textContent = `未提供来源 ${number.format(period.referrers.direct || 0)} 次，站内跳转 ${number.format(period.referrers.internal || 0)} 次` +
    (unclassified ? `，其他未细分 ${number.format(unclassified)} 次。` : "。");
  showList("visitTags", entries(period.tags).map(([key, n]) => [key === "none" ? "未带渠道标记" : label(key), n]), "次");
  showList("visitCountries", entries(period.countries).map(([key, n]) => [
    /^[A-Z]{2}$/.test(key) && key !== "XX" ? regions.of(key) : "未知地区", n,
  ]), "次");

  const sources = entries(period.installerSources);
  const known = sources.filter(([key]) => (key.startsWith("site:") || key.startsWith("tag:")) && key !== "tag:other");
  const knownCount = total(known.map(([, n]) => n));
  const recorded = total(sources.map(([, n]) => n));
  const historical = Math.max(0, period.installers - recorded);
  $("installerSummary").textContent = `全部版本共 ${number.format(period.installers)} 次请求，其中 ${number.format(knownCount)} 次可识别渠道。`;
  showList("installerSources", known.map(([key, n]) => [installerLabel(key), n]), "次", "本期尚无可识别的下载渠道");
  $("installerUnknown").textContent = `未识别渠道 ${number.format(recorded - knownCount)} 次` +
    (historical ? `，另有 ${number.format(historical)} 次旧记录未采集渠道。` : "。");
  $("launchAttribution").textContent = `同期首次启动 ${number.format(period.firstInstalls)} 个安装。App 仅上报匿名安装编号，单个安装的下载渠道未知。`;
}

// Assets published within the period have a known zero opening count, even
// before snapshots existed. Missing baselines for older assets stay unknown.
export function periodReleaseCounts(files, period) {
  let known = 0;
  let missing = 0;
  for (const file of files) {
    const opening = period.githubOpening[file.id] ?? (file.createdDay >= period.start ? 0 : null);
    if (opening === null || opening > file.requests) missing++;
    else known += file.requests - opening;
  }
  return { known, missing };
}

export function renderGithubSources(github, period) {
  const tbody = $("releaseRows");
  tbody.replaceChildren();
  const releases = github?.releases;
  $("siteReleaseCount").textContent = "—";
  $("githubReleaseCount").textContent = "—";
  if (github === undefined) {
    $("releaseSummary").textContent = "正在读取 GitHub 发布记录…";
    $("repoSummary").textContent = "正在读取 GitHub 来源…";
    $("repoSources").replaceChildren();
    return;
  }
  if (!Array.isArray(releases)) {
    $("releaseSummary").textContent = "GitHub 发布记录暂不可用";
  } else {
    let githubTotal = 0;
    let websiteTotal = 0;
    let versions = 0;
    let missing = 0;
    for (const release of releases) {
      if (!release.files.length) continue;
      if (!period) continue;
      const { known: gh, missing: gaps } = periodReleaseCounts(release.files, period);
      const site = total(release.files.map((file) => period.installerFiles[file.name] || 0));
      missing += gaps;
      githubTotal += gh;
      websiteTotal += site;
      versions++;
      const tr = document.createElement("tr");
      for (const text of [release.tag, number.format(site), gaps ? (gh ? "≥ " + number.format(gh) : "待采样") : number.format(gh), number.format(total(release.files.map((f) => f.requests)))]) {
        const td = document.createElement("td");
        td.textContent = text;
        tr.append(td);
      }
      tbody.append(tr);
    }
    if (period && versions) {
      $("siteReleaseCount").textContent = number.format(websiteTotal);
      $("githubReleaseCount").textContent = missing ? (githubTotal ? "≥ " + number.format(githubTotal) : "待采样") : number.format(githubTotal);
    }
    $("releaseSummary").textContent = !period ? "统计周期暂不可用" : !versions ? "暂无可比较的安装包"
      : missing ? "部分安装包缺少期初采样" : `${versions} 个版本`;
  }

  if (!tbody.childElementCount) {
    const cell = tbody.insertRow().insertCell();
    cell.colSpan = 4;
    cell.className = "empty-cell";
    cell.textContent = $("releaseSummary").textContent;
  }

  const refs = github?.referrers;
  if (Array.isArray(refs)) {
    $("repoSummary").textContent = "固定近 14 天，按各来源的独立访客排序。同一人可能出现在多个来源中。";
    showList("repoSources", refs.map((r) => [label(r.referrer), r.uniques]).sort((a, b) => b[1] - a[1]), "位", "GitHub 暂无可识别的来源网站");
  } else {
    $("repoSources").replaceChildren();
    $("repoSummary").textContent = github?.trafficStatus === "unconfigured"
      ? "固定近 14 天。尚未连接仓库流量权限，可在 GitHub 查看。"
      : "GitHub 来源数据暂时无法读取，可稍后刷新或查看仓库流量。";
  }
}
