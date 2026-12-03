import { rankRowsWithOther } from "./rank.js";

const $ = (id) => document.getElementById(id);
const number = new Intl.NumberFormat("zh-CN");
const regions = new Intl.DisplayNames(["zh-CN"], { type: "region" });
const labels = new Map(Object.entries({
  "github.com": "GitHub", github: "GitHub", x: "X", "t.co": "X 短链接", "x.com": "X",
  google: "Google", bing: "必应", reddit: "Reddit", sspai: "少数派", bilibili: "哔哩哔哩",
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
  for (const [key, count] of rankRowsWithOther(items, id === "repoSources" ? 10 : 8)) {
    const row = document.createElement("div");
    const name = document.createElement("span");
    name.textContent = key;
    const value = document.createElement("strong");
    value.textContent = number.format(count) + " " + unit;
    row.append(name, value);
    list.append(row);
  }
}

function visitLabel(key) {
  if (key === "internal") return "官网站内跳转";
  if (key === "direct") return "未提供来源网站";
  return label(key);
}

function installerLabel(key) {
  if (key.startsWith("tag:")) return "推广链接 · " + label(key.slice(4));
  if (key.startsWith("site:")) return "来源网站 · " + label(key.slice(5));
  return "未识别来源";
}

export function renderSiteSources(period) {
  if (!period) {
    $("sourceDates").textContent = "当前统计服务尚未提供来源明细";
    for (const id of ["visitSummary", "installerSummary", "launchAttribution"]) $(id).textContent = "暂无数据";
    for (const id of ["visitSources", "installerSources", "visitTags", "visitCountries"]) $(id).replaceChildren();
    return;
  }
  $("sourceDates").textContent = `${period.start} 至 ${period.end}（PT），含今日截至刷新时的数据。`;
  const refs = entries(period.referrers);
  const visits = total(Object.values(period.referrers));
  const top = refs.find(([key]) => key !== "internal" && key !== "direct");
  $("visitSummary").textContent = top
    ? `官网共 ${number.format(visits)} 次访问。已知外部来源中，${label(top[0])} 最多（${top[1]} 次）。`
    : `官网共 ${number.format(visits)} 次访问，尚无可识别的外部网站。`;
  const topTag = entries(period.tags).find(([key]) => key !== "none" && key !== "other");
  if (topTag) $("visitSummary").textContent += ` 推广链接以 ${label(topTag[0])} 最多（${topTag[1]} 次访问）。`;
  showList("visitSources", refs.map(([key, n]) => [visitLabel(key), n]), "次");
  showList("visitTags", entries(period.tags).map(([key, n]) => [key === "none" ? "未带渠道标记" : label(key), n]), "次");
  showList("visitCountries", entries(period.countries).map(([key, n]) => [
    /^[A-Z]{2}$/.test(key) && key !== "XX" ? regions.of(key) : "未知地区", n,
  ]), "次");

  const sources = entries(period.installerSources);
  const known = total(sources.filter(([key]) => key !== "unknown").map(([, n]) => n));
  const rows = sources.map(([key, n]) => [installerLabel(key), n]);
  const historical = period.installers - total(Object.values(period.installerSources));
  if (historical > 0) rows.push(["旧记录未区分安装包渠道", historical]);
  rows.sort((a, b) => b[1] - a[1]);
  $("installerSummary").textContent = `官网安装包共 ${number.format(period.installers)} 次下载请求，其中 ${number.format(known)} 次可识别渠道。`;
  showList("installerSources", rows, "次");
  $("launchAttribution").textContent = `同期有 ${number.format(period.firstInstalls)} 个安装首次启动。App 仅上报匿名安装编号，无法对应到推广帖或下载入口。`;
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
  if (!Array.isArray(releases)) {
    $("releaseSummary").textContent = "GitHub 安装包统计暂时无法读取，可稍后刷新。";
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
    $("releaseSummary").textContent = !period ? "官网统计周期暂不可用。" : versions
      ? `所列版本本期官网 ${number.format(websiteTotal)} 次，GitHub ${missing ? (githubTotal ? "至少 " + number.format(githubTotal) + " 次" : "暂无完整数据") : number.format(githubTotal) + " 次"}。` +
        (missing ? "部分旧包缺少期初计数。" : "")
      : "最近的正式版暂无可比较的安装包。";
  }

  const refs = github?.referrers;
  if (Array.isArray(refs)) {
    $("repoSummary").textContent = "按来源列出近 14 天的独立访客数。同一人可能通过多个网站进入仓库。";
    showList("repoSources", refs.map((r) => [label(r.referrer), r.uniques]).sort((a, b) => b[1] - a[1]), "位", "GitHub 暂无可识别的来源网站");
  } else {
    $("repoSources").replaceChildren();
    $("repoSummary").textContent = github?.trafficStatus === "unconfigured"
      ? "尚未连接 GitHub 仓库流量权限。管理员可通过下方链接查看来源。"
      : "GitHub 来源数据暂时无法读取，可稍后刷新或查看仓库流量。";
  }
}
