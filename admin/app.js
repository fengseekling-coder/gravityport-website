// GravityPort Admin Console Controller
import { setupTrendChart } from "./trend.js";
import { renderSiteSources, renderGithubSources } from "./acquisition.js";

(function () {
  const $ = (id) => document.getElementById(id);
  const number = new Intl.NumberFormat("zh-CN");
  const formatCount = (count) => Number.isFinite(count) ? number.format(count) : "—";

  // Pacific Time (America/Los_Angeles) formatters
  const pacificDateTimeParts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

  const pacificDateParts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    month: "2-digit",
    day: "2-digit",
  });

  function formatPacificDateTime(timestamp) {
    const time = Number(timestamp);
    if (!Number.isFinite(time)) return "—";
    const parts = Object.fromEntries(pacificDateTimeParts.formatToParts(new Date(time)).map((p) => [p.type, p.value]));
    return `${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
  }

  function formatPacificDate(timestamp) {
    const time = Number(timestamp);
    if (!Number.isFinite(time)) return "—";
    const parts = Object.fromEntries(pacificDateParts.formatToParts(new Date(time)).map((p) => [p.type, p.value]));
    return `${parts.month}-${parts.day}`;
  }

  function showToast(msg) {
    const toast = $("toastNotice");
    if (!toast) return;
    toast.textContent = msg;
    toast.hidden = false;
    window.clearTimeout(toast._timer);
    toast._timer = window.setTimeout(() => {
      toast.hidden = true;
    }, 1800);
  }

  // --- LocalStorage Read State for Feedback ---
  const READ_STORAGE_KEY = "gp_admin_read_feedback_ids";

  function getReadFeedbackIds() {
    try {
      const raw = window.localStorage.getItem(READ_STORAGE_KEY);
      if (!raw) return new Set();
      const arr = JSON.parse(raw);
      return new Set(Array.isArray(arr) ? arr : []);
    } catch {
      return new Set();
    }
  }

  function markFeedbackAsRead(id) {
    if (!id) return;
    try {
      const set = getReadFeedbackIds();
      set.add(String(id));
      window.localStorage.setItem(READ_STORAGE_KEY, JSON.stringify([...set]));
      updateUnreadBadges();
    } catch {}
  }

  function markAllFeedbackAsRead(ids) {
    try {
      const set = getReadFeedbackIds();
      ids.forEach((id) => set.add(String(id)));
      window.localStorage.setItem(READ_STORAGE_KEY, JSON.stringify([...set]));
      updateUnreadBadges();
    } catch {}
  }

  // --- HTTP Helpers ---
  function requireLogin() {
    window.location.replace("./login.html?expired=1");
  }

  // Shown when fetch itself throws (network layer): an expired Cloudflare
  // Access session redirects cross-site and the browser blocks it, which only
  // surfaces as a TypeError. No automatic reload, to avoid a reload loop.
  function showNetworkNotice() {
    const notice = $("networkNotice");
    if (notice) notice.hidden = false;
  }

  async function fetchJson(url) {
    let response;
    try {
      response = await fetch(url, { cache: "no-store", credentials: "same-origin" });
    } catch (err) {
      if (err instanceof TypeError) showNetworkNotice();
      throw err;
    }
    if (response.status === 401) {
      requireLogin();
      return null;
    }
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return response.json();
  }

  // --- State Variables ---
  let statsData = null;
  let githubData;
  let installsCurrentPage = 1;
  let installsTotal = 0;
  let installsPageSize = 50;
  let installsSearchQuery = "";
  let installsVersionFilter = "";
  let installsPlatformFilter = "";
  const expandedInstallIds = new Set();
  const installHistoryCache = new Map();

  let allFeedbackItems = [];
  let feedbackNextBefore = null;
  let activeFeedbackKind = "all";
  const diagnosticsCache = new Map();

  const renderTrendChart = setupTrendChart();
  const views = { overview: "overviewView", sources: "sourcesView", installs: "installsView", feedback: "feedbackView" };
  const oldSections = { "zone-overview": "overview", "zone-recent-feedback": "overview", "zone-acquisition": "sources",
    "zone-link-builder": "sources", "zone-rollout": "installs", "zone-installs": "installs" };

  function openCampaignDialog() {
    if (!$("campaignDialog").open) $("campaignDialog").showModal();
    $("campaignRefInput").focus();
  }

  function updateRoute(event) {
    const hash = window.location.hash.slice(1);
    const target = Object.hasOwn(oldSections, hash) ? oldSections[hash] : hash;
    const route = Object.hasOwn(views, target) ? target : "overview";
    for (const [key, id] of Object.entries(views)) $(id).hidden = key !== route;
    for (const link of document.querySelectorAll(".nav-tab")) {
      if (link.hash === "#" + route) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    const heading = $(views[route]).querySelector("h1");
    document.title = heading.textContent + " · GravityPort";
    if ($("campaignDialog").open) $("campaignDialog").close();
    if (event) heading.focus({ preventScroll: true });
    if (Object.hasOwn(oldSections, hash) && $(hash)) $(hash).scrollIntoView();
    else window.scrollTo(0, 0);
    if (hash === "zone-link-builder") openCampaignDialog();
    if (route === "feedback") loadAllFeedbackPage(true);
  }
  window.addEventListener("hashchange", updateRoute);

  function createLoadingRow(message, colspan = 8) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = colspan;
    td.className = "empty-cell";
    td.textContent = message;
    tr.appendChild(td);
    return tr;
  }

  function createEmptyCard(text) {
    const div = document.createElement("div");
    div.className = "empty-card";
    div.textContent = text;
    return div;
  }

  function renderTotalDownloads(github) {
    const site = statsData?.lifetimeSiteInstallerRequests;
    const repo = github?.installerRequests;
    const known = Number.isFinite(site) && Number.isFinite(repo);
    $("totalDownloadsVal").textContent = known ? formatCount(site + repo) : "—";
    const repoText = github === undefined ? "读取中" : Number.isFinite(repo) ? formatCount(repo) + " 次" : "暂不可用";
    const siteText = Number.isFinite(site) ? formatCount(site) + " 次" : "暂不可用";
    $("totalDownloadSources").textContent = `官网 ${siteText} · GitHub ${repoText}`;
  }

  function renderKpiCards() {
    const daily = statsData.daily || [];
    const today = daily.at(-1);
    const active = today?.activeInstalls;
    const added = today?.firstLaunches;
    const returning = Number.isFinite(active) && Number.isFinite(added) ? active - added : null;
    $("dauVal").textContent = formatCount(active);
    $("firstLaunchesVal").textContent = formatCount(added);
    $("returningVal").textContent = formatCount(returning);
    const users = statsData.knownInstallationInstances;
    const monthly = statsData.activeInstalls30d;
    $("totalUsersVal").textContent = formatCount(users);
    $("totalLaunchesVal").textContent = formatCount(statsData.reportedFirstLaunches);
    const removals = statsData.windowsReportedUninstalls;
    $("totalUninstallsVal").textContent = formatCount(removals);
    $("totalUninstallNote").textContent = Number.isFinite(removals)
      ? (removals ? "仅覆盖新版 Windows 安装包，同一安装计一次" : "尚未收到回报，仅覆盖新版 Windows 安装包")
      : "当前统计服务尚未提供卸载数据";
    $("weeklyVal").textContent = formatCount(statsData.activeInstalls7d);
    $("monthlyVal").textContent = formatCount(monthly);
    $("inactiveVal").textContent = Number.isFinite(users) && Number.isFinite(monthly) && users >= monthly ? formatCount(users - monthly) : "—";
    renderTotalDownloads(githubData);
    $("mixNew").style.width = (active && returning !== null ? added / active * 100 : 0) + "%";
    $("mixReturning").style.width = (active && returning !== null ? returning / active * 100 : 0) + "%";
    $("activityDate").textContent = today ? today.date + " · 太平洋时间（PT） · 按匿名安装编号去重" : "暂无每日统计记录";
    const historySelect = $("activityWindow");
    const previous = historySelect.value;
    const months = new Set((statsData.userHistory || []).map((row) => row.day.slice(0, 7)));
    historySelect.replaceChildren(new Option("近 7 天", "7"), new Option("近 30 天", "30"));
    for (const month of months) historySelect.add(new Option(month, month));
    historySelect.value = [...historySelect.options].some((o) => o.value === previous) ? previous : "7";
    renderActivityRows();
  }

  function renderActivityRows() {
    if (!statsData) return;
    const scope = $("activityWindow").value;
    const rows = scope === "7" || scope === "30"
      ? (statsData.daily || []).slice(-Number(scope)).reverse().map((d) => ({ day: d.date, active: d.activeInstalls, added: d.firstLaunches }))
      : (statsData.userHistory || []).filter((r) => r.day.startsWith(scope + "-"));
    if (!rows.length) {
      $("activityRows").replaceChildren(createLoadingRow("所选日期范围暂无上报", 4));
      return;
    }
    $("activityRows").replaceChildren(...rows.map((r) => {
      const tr = document.createElement("tr");
      const returning = Number.isFinite(r.active) && Number.isFinite(r.added) ? r.active - r.added : null;
      for (const text of [r.day, formatCount(r.active), formatCount(r.added), formatCount(returning)]) {
        const td = document.createElement("td");
        td.textContent = text;
        tr.append(td);
      }
      return tr;
    }));
  }

  // --- Render Rollout & Platform ---
  function renderRollout() {
    if (!statsData) return;
    const rollout = Array.isArray(statsData.rollout) ? statsData.rollout : [];

    if (rollout.length > 0) {
      const hero = rollout[0];
      $("rolloutHeroVersionTag").textContent = `v${hero.version}`;
      const ratePct = Math.round((hero.shareOfActive7d || 0) * 1000) / 10;
      $("rolloutHeroRate").textContent = `${ratePct}%`;
      $("rolloutHeroInstalls").textContent = `${hero.currentInstalls} 台`;
      $("rolloutHeroEver").textContent = `${hero.everReached} 台`;
      $("rolloutProgressBar").style.width = `${Math.min(100, ratePct)}%`;
    } else {
      for (const id of ["rolloutHeroVersionTag", "rolloutHeroRate", "rolloutHeroInstalls", "rolloutHeroEver"]) $(id).textContent = "—";
      $("rolloutProgressBar").style.width = "0%";
    }

    const versionList = $("versionList");
    versionList.innerHTML = "";
    rollout.forEach((v, index) => {
      const share = Math.round((v.shareOfActive7d || 0) * 1000) / 10;
      const row = document.createElement("div");
      row.className = "version-row";

      const nameSpan = document.createElement("span");
      nameSpan.className = "ver-name";
      nameSpan.textContent = `v${v.version}`;

      const barWrap = document.createElement("div");
      barWrap.className = "ver-bar-wrap";
      const barFill = document.createElement("div");
      barFill.className = `ver-bar-fill ${index === 0 ? "" : "dim"}`;
      barFill.style.width = `${Math.max(0, share)}%`;
      barWrap.appendChild(barFill);

      const numSpan = document.createElement("span");
      numSpan.className = "ver-numbers";
      numSpan.textContent = `${v.currentInstalls} 台 · ${share}% 活跃`;

      row.append(nameSpan, barWrap, numSpan);
      versionList.appendChild(row);
    });

    // In-app updates
    const updateCount = statsData.totalUpdateDownloadRequests || 0;
    $("updateDownloadText").textContent = `软件内更新下载请求：${number.format(updateCount)} 次`;

    $("extensionDownloadText").textContent = `近 30 天扩展下载：${number.format(statsData.extensionDownloads30d || 0)} 次`;

    // Platform
    const p = statsData.platformInstalls || {};
    const totalKnown = statsData.knownInstallationInstances || 1;
    const macCount = p.macos || 0;
    const winCount = p.windows || 0;
    const otherCount = p.other || 0;

    const macPct = Math.round((macCount / totalKnown) * 1000) / 10;
    const winPct = Math.round((winCount / totalKnown) * 1000) / 10;
    $("macosCount").textContent = `${macCount} 台 (${macPct}%)`;
    $("windowsCount").textContent = `${winCount} 台 (${winPct}%)`;
    $("macosBar").style.width = `${macPct}%`;
    $("windowsBar").style.width = `${winPct}%`;

    const platArchs = statsData.platformArchInstalls || {};
    renderPlatformArchRow("macosArchRow", platArchs.macos, "macos");
    renderPlatformArchRow("windowsArchRow", platArchs.windows, "windows");

    if (otherCount > 0) {
      $("otherPlatformBox").hidden = false;
      const otherPct = Math.round((otherCount / totalKnown) * 1000) / 10;
      $("otherCount").textContent = `${otherCount} 台 (${otherPct}%)`;
      $("otherBar").style.width = `${otherPct}%`;
      renderPlatformArchRow("otherArchRow", platArchs.other, "other");
    } else {
      $("otherPlatformBox").hidden = true;
    }
  }

  function renderPlatformArchRow(containerId, archMap, platformName) {
    const container = $(containerId);
    if (!container) return;
    container.replaceChildren();

    if (!archMap || typeof archMap !== "object") return;
    const entries = Object.entries(archMap);
    if (entries.length === 0) return;

    entries.forEach(([arch, count]) => {
      const tag = document.createElement("span");
      tag.className = "arch-tag";
      let label = arch;
      if (platformName === "macos") {
        if (arch === "arm64") label = `Apple Silicon (${arch})`;
        else if (arch === "x64") label = `Intel (${arch})`;
      }
      tag.textContent = `${label}: ${number.format(count)} 台`;
      container.appendChild(tag);
    });
  }

  // --- Render Installation Table (Live Fetch) ---
  let installsRequest = 0;
  async function loadInstallsPage() {
    const request = ++installsRequest;
    const tbody = $("installTableBody");
    tbody.replaceChildren(createLoadingRow("正在读取数据…", 8));

    try {
      const params = new URLSearchParams();
      params.set("page", String(installsCurrentPage));
      if (installsVersionFilter) params.set("version", installsVersionFilter);
      if (installsPlatformFilter) params.set("platform", installsPlatformFilter);
      if (installsSearchQuery) params.set("search", installsSearchQuery);

      const data = await fetchJson(`./installs.json?${params.toString()}`);
      if (!data) return;

      if (request !== installsRequest) return;
      installsTotal = data.total || 0;
      installsPageSize = data.pageSize || 50;
      const items = Array.isArray(data.items) ? data.items : [];

      renderInstallsTableRows(items, request);
    } catch (err) {
      if (request !== installsRequest) return;
      tbody.replaceChildren(createLoadingRow(`读取设备明细失败：${err.message}`, 8));
    }
  }

  function renderInstallsTableRows(items, request) {
    const tbody = $("installTableBody");
    tbody.innerHTML = "";

    $("installsCountLabel").textContent = `共 ${number.format(installsTotal)} 台`;
    const totalPages = Math.ceil(installsTotal / installsPageSize) || 1;
    $("installPageInfo").textContent = `共 ${number.format(installsTotal)} 台`;
    $("installPageIndicator").textContent = `第 ${installsCurrentPage} / ${totalPages} 页`;
    $("installPrevPage").disabled = installsCurrentPage <= 1;
    $("installNextPage").disabled = installsCurrentPage >= totalPages;

    if (items.length === 0) {
      tbody.replaceChildren(createLoadingRow("没有找到匹配的电脑记录", 8));
      return;
    }

    const latestVersion = statsData?.rollout?.[0]?.version;

    items.forEach((item) => {
      const tr = document.createElement("tr");
      tr.className = `install-row ${expandedInstallIds.has(item.installId) ? "expanded" : ""}`;

      const shortId = `${item.installId.slice(0, 8)}…${item.installId.slice(-4)}`;
      const isLatest = item.version === latestVersion;

      const platText = item.platform === "macos" ? `macOS (${item.arch})` : item.platform === "windows" ? `Windows (${item.arch})` : item.platform;

      // Col 1: UUID
      const tdUuid = document.createElement("td");
      tdUuid.className = "col-uuid";
      const uuidCell = document.createElement("div");
      uuidCell.className = "uuid-cell";
      const uuidSpan = document.createElement("span");
      uuidSpan.title = item.installId;
      uuidSpan.textContent = shortId;
      const copyBtn = document.createElement("button");
      copyBtn.className = "copy-uuid-btn";
      copyBtn.type = "button";
      copyBtn.title = "复制完整编号";
      copyBtn.textContent = "复制";
      copyBtn.onclick = (e) => {
        e.stopPropagation();
        navigator.clipboard?.writeText(item.installId).then(() => showToast("已复制安装编号")).catch(() => showToast("复制失败，可展开版本记录选取完整编号"));
        if (!navigator.clipboard) showToast("可展开版本记录选取完整编号");
      };
      uuidCell.append(uuidSpan, copyBtn);
      tdUuid.append(uuidCell);

      // Col 2: Platform
      const tdPlat = document.createElement("td");
      tdPlat.className = "col-platform";
      const platCell = document.createElement("div");
      platCell.className = "platform-cell";
      platCell.textContent = platText;
      tdPlat.appendChild(platCell);

      // Col 3: Version
      const tdVer = document.createElement("td");
      tdVer.className = "col-version";
      const verBadge = document.createElement("span");
      verBadge.className = `ver-badge ${isLatest ? "latest" : ""}`;
      verBadge.textContent = item.version;
      tdVer.appendChild(verBadge);

      // Col 4: Heat
      const tdHeat = document.createElement("td");
      tdHeat.className = "col-heat";
      const heatDots = document.createElement("div");
      heatDots.className = "heat-dots";
      heatDots.title = `最近 7 天内活跃 ${item.activeDays7 || 0} 天`;
      heatDots.setAttribute("role", "img");
      heatDots.setAttribute("aria-label", heatDots.title);
      for (const { date } of (statsData.daily || []).slice(-7)) {
        const dot = document.createElement("span");
        dot.className = `heat-dot ${item.activeDates?.includes(date) ? "active" : ""}`;
        dot.title = date + (item.activeDates?.includes(date) ? " · 活跃" : " · 无上报");
        heatDots.appendChild(dot);
      }
      tdHeat.appendChild(heatDots);

      // Col 5: Days active
      const tdDays = document.createElement("td");
      tdDays.className = "col-days";
      const daysStrong = document.createElement("strong");
      daysStrong.className = "days-active-val";
      daysStrong.textContent = String(item.activeDays30 || 0);
      daysStrong.title = (item.activeDates || []).join("、");
      tdDays.append(daysStrong, document.createTextNode(" / 30"));

      // Col 6: First seen
      const tdFirst = document.createElement("td");
      tdFirst.className = "col-first";
      const firstSpan = document.createElement("span");
      firstSpan.className = "time-cell";
      firstSpan.textContent = formatPacificDate(item.firstSeenAt);
      tdFirst.appendChild(firstSpan);

      // Col 7: Last seen
      const tdLast = document.createElement("td");
      tdLast.className = "col-last";
      const lastSpan = document.createElement("span");
      lastSpan.className = "time-cell";
      lastSpan.textContent = formatPacificDateTime(item.lastSeenAt);
      tdLast.appendChild(lastSpan);

      // Col 8: Toggle
      const tdToggle = document.createElement("td");
      tdToggle.className = "col-toggle";
      const arrowSpan = document.createElement("button");
      arrowSpan.type = "button";
      arrowSpan.setAttribute("aria-label", "安装详情 " + shortId);
      arrowSpan.setAttribute("aria-expanded", String(expandedInstallIds.has(item.installId)));
      arrowSpan.className = "action-arrow";
      arrowSpan.textContent = "›";
      tdToggle.appendChild(arrowSpan);

      tr.append(tdUuid, tdPlat, tdVer, tdHeat, tdDays, tdFirst, tdLast, tdToggle);

      tr.onclick = async (event) => {
        const keepFocus = event.target === arrowSpan && document.activeElement === arrowSpan;
        if (expandedInstallIds.has(item.installId)) {
          expandedInstallIds.delete(item.installId);
        } else {
          expandedInstallIds.add(item.installId);
          if (!installHistoryCache.has(item.installId)) {
            try {
              const h = await fetchJson(`./install-history.json?id=${encodeURIComponent(item.installId)}`);
              installHistoryCache.set(item.installId, Array.isArray(h) ? h : []);
            } catch {
              expandedInstallIds.delete(item.installId);
              showToast("版本记录读取失败，可重新展开");
            }
          }
        }
        if (request !== installsRequest) return;
        renderInstallsTableRows(items, request);
        if (keepFocus) tbody.querySelectorAll(".action-arrow")[items.indexOf(item)]?.focus({ preventScroll: true });
      };

      tbody.appendChild(tr);

      // Accordion timeline row
      if (expandedInstallIds.has(item.installId)) {
        const history = installHistoryCache.get(item.installId) || [
          { version: item.version, firstSeenAt: item.versionSince, fromVersion: item.previousVersion }
        ];

        const timelineTr = document.createElement("tr");
        timelineTr.className = "timeline-row";
        const tdTimeline = document.createElement("td");
        tdTimeline.colSpan = 8;
        const box = document.createElement("div");
        box.className = "timeline-box";
        const title = document.createElement("div");
        title.className = "timeline-title";
        title.textContent = item.installId;
        const details = document.createElement("dl");
        details.className = "install-summary";
        const activeDates = (item.activeDates || []).slice().sort().reverse();
        for (const [key, value] of [
          ["首次上报", formatPacificDateTime(item.firstSeenAt) + " PT"],
          ["最近使用", formatPacificDateTime(item.lastSeenAt) + " PT"],
          [`近 30 天活跃 ${item.activeDays30 || 0} 天`, activeDates.map((day) => day.slice(5)).join("、") || (item.activeDays30 ? "日期明细未提供" : "无上报")],
        ]) {
          const term = document.createElement("dt");
          const description = document.createElement("dd");
          term.textContent = key;
          description.textContent = value;
          details.append(term, description);
        }
        const historyHeading = document.createElement("h3");
        historyHeading.className = "timeline-title";
        historyHeading.textContent = "版本记录";
        const itemsWrap = document.createElement("div");
        itemsWrap.className = "timeline-items";

        history.forEach((h) => {
          const itemEl = document.createElement("div");
          itemEl.className = "timeline-item";
          const dot = document.createElement("span");
          dot.className = "timeline-dot";
          const ver = document.createElement("span");
          ver.className = "timeline-ver";
          ver.textContent = `v${h.version}`;
          const from = document.createElement("span");
          from.className = "timeline-from";
          from.textContent = h.fromVersion ? `升级自 v${h.fromVersion}` : "首次安装";
          const time = document.createElement("span");
          time.className = "timeline-time";
          time.textContent = h.firstSeenAt ? formatPacificDateTime(h.firstSeenAt) : "初始接入";
          itemEl.append(dot, ver, from, time);
          itemsWrap.appendChild(itemEl);
        });

        if (!history.length) itemsWrap.textContent = "暂无版本记录";
        box.append(title, details, historyHeading, itemsWrap);
        tdTimeline.appendChild(box);
        timelineTr.appendChild(tdTimeline);
        tbody.appendChild(timelineTr);
      }
    });
  }

  // --- Render Feedback Stream ---
  function describeApp(app) {
    if (!app || typeof app !== "object") return "未知版本";
    const parts = [
      app.product || "GravityPort",
      app.version ? `v${String(app.version).replace(/^v/, "")}` : "",
      app.platform === "macos" ? "macOS" : app.platform === "windows" ? "Windows" : app.platform || "",
      app.osVersion ? String(app.osVersion) : "",
      app.arch ? String(app.arch) : "",
    ].filter(Boolean);
    return parts.join(" · ");
  }

  function createFeedbackCard(item, readSet) {
    const card = document.createElement("article");
    const isUnread = !readSet.has(String(item.id));
    card.className = `feedback-card ${isUnread ? "unread" : ""}`;
    card.dataset.id = item.id;

    const kindClass = item.kind === "bug" ? "kind-bug" : item.kind === "idea" ? "kind-idea" : "kind-other";
    const kindLabel = item.kind === "bug" ? "缺陷" : item.kind === "idea" ? "建议" : "其他";
    const timeStr = item.receivedAt ? formatPacificDateTime(new Date(item.receivedAt).getTime()) + " PT" : "时间未知";

    const head = document.createElement("div");
    head.className = "feedback-head";
    const kindBadge = document.createElement("span");
    kindBadge.className = `feedback-kind-badge ${kindClass}`;
    kindBadge.textContent = kindLabel;
    const timeBadge = document.createElement("span");
    timeBadge.className = "feedback-time";
    timeBadge.textContent = timeStr;
    head.append(kindBadge, timeBadge);
    card.appendChild(head);

    const body = document.createElement("div");
    body.className = "feedback-body";
    body.textContent = item.message || "";
    card.appendChild(body);

    const metaRow = document.createElement("div");
    metaRow.className = "feedback-meta-row";

    const envTags = document.createElement("div");
    envTags.className = "env-tags";
    const appTag = document.createElement("span");
    appTag.className = "meta-env-tag";
    appTag.textContent = describeApp(item.app);
    const localeTag = document.createElement("span");
    localeTag.className = "meta-env-tag";
    localeTag.textContent = item.locale === "en" ? "英文" : "中文";
    envTags.append(appTag, localeTag);
    metaRow.appendChild(envTags);

    const actions = document.createElement("div");
    actions.className = "feedback-actions";
    if (item.contact) {
      const contactSpan = document.createElement("span");
      contactSpan.className = "contact-pill";
      contactSpan.textContent = `联系方式: ${item.contact}`;
      actions.appendChild(contactSpan);
    }

    if (item.hasDiagnostics) {
      const diagBtn = document.createElement("button");
      diagBtn.className = "diagnostics-btn";
      diagBtn.type = "button";
      diagBtn.textContent = `查看诊断日志 (${item.diagnosticsLength || 0} 字)`;
      actions.appendChild(diagBtn);

      const diagWrap = document.createElement("div");
      diagWrap.hidden = true;
      card.appendChild(diagWrap);

      diagBtn.onclick = async () => {
        if (!diagWrap.hidden) {
          diagWrap.hidden = true;
          diagBtn.textContent = `查看诊断日志 (${item.diagnosticsLength || 0} 字)`;
          return;
        }

        diagWrap.hidden = false;
        diagBtn.textContent = "收起诊断日志";

        if (!diagnosticsCache.has(item.id)) {
          const loadingPre = document.createElement("pre");
          loadingPre.className = "diagnostics-pre";
          loadingPre.textContent = "正在加载诊断日志…";
          diagWrap.replaceChildren(loadingPre);
          try {
            const detail = await fetchJson(`./feedback-item.json?id=${encodeURIComponent(item.id)}`);
            const diagText = detail?.diagnostics || "（这条反馈没有诊断日志正文）";
            diagnosticsCache.set(item.id, diagText);
          } catch {
            loadingPre.textContent = "诊断日志读取失败，收起后可重新读取。";
            return;
          }
        }
        const loadedPre = document.createElement("pre");
        loadedPre.className = "diagnostics-pre";
        loadedPre.textContent = diagnosticsCache.get(item.id) || "（这条反馈没有诊断日志正文）";
        diagWrap.replaceChildren(loadedPre);
      };
    }

    metaRow.appendChild(actions);
    card.appendChild(metaRow);

    if (isUnread) {
      const mark = document.createElement("button");
      mark.className = "mark-read";
      mark.type = "button";
      mark.textContent = "标为已读";
      actions.append(mark);
      const read = () => {
        markFeedbackAsRead(item.id);
        for (const el of document.querySelectorAll(".feedback-card.unread")) {
          if (el.dataset.id !== String(item.id)) continue;
          el.classList.remove("unread");
          el.querySelector(".mark-read")?.remove();
        }
        if ($("unreadOnly").checked) renderFilteredAllFeedback();
      };
      mark.onclick = read;
      card.onclick = (event) => { if (!event.target.closest("button, a, pre")) read(); };
    }
    return card;
  }

  let recentFeedbackItems = [];
  let hasFullFeedback = false;
  let feedbackRequest = 0;
  function updateUnreadBadges() {
    const read = getReadFeedbackIds();
    const known = new Set([...recentFeedbackItems, ...allFeedbackItems].map((item) => String(item.id)));
    const unread = [...known].filter((id) => !read.has(id)).length;
    const recent = recentFeedbackItems.filter((item) => !read.has(String(item.id))).length;
    const loaded = allFeedbackItems.filter((item) => !read.has(String(item.id))).length;
    const nav = $("navFeedbackBadge");
    nav.hidden = !unread;
    nav.textContent = String(unread);
    nav.setAttribute("aria-label", `已加载反馈中有 ${unread} 条未读`);
    $("recentFeedbackUnreadBadge").hidden = !recent;
    $("recentFeedbackUnreadBadge").textContent = `${recent} 条未读`;
    $("allFeedbackUnreadCount").textContent = hasFullFeedback ? String(loaded) : "—";
    $("markAllReadBtn").disabled = !hasFullFeedback || !loaded;
  }

  async function loadRecentFeedback() {
    const container = $("recentFeedbackList");
    try {
      const data = await fetchJson("./feedback.json?limit=5");
      if (!data) return;

      const items = Array.isArray(data.items) ? data.items : [];
      recentFeedbackItems = items;
      updateUnreadBadges();
      container.innerHTML = "";

      if (items.length === 0) {
        container.replaceChildren(createEmptyCard("还没有收到反馈。"));
        return;
      }

      const readSet = getReadFeedbackIds();
      items.forEach((it) => {
        container.appendChild(createFeedbackCard(it, readSet));
      });
      updateUnreadBadges();
    } catch {
      container.replaceChildren(createEmptyCard("暂无反馈数据或接口不可用。"));
    }
  }

  async function loadAllFeedbackPage(isReset = false) {
    const list = $("allFeedbackList");
    const loadMoreBtn = $("loadMoreFeedbackBtn");

    if (isReset) {
      hasFullFeedback = false;
      allFeedbackItems = [];
      feedbackNextBefore = null;
      updateUnreadBadges();
      loadMoreBtn.hidden = true;
      list.replaceChildren(createEmptyCard("正在读取反馈列表…"));
    }

    const request = ++feedbackRequest;
    loadMoreBtn.disabled = true;
    try {
      const query = feedbackNextBefore
        ? `?before=${encodeURIComponent(feedbackNextBefore)}&limit=50`
        : "?limit=50";
      const data = await fetchJson(`./feedback.json${query}`);
      if (!data || request !== feedbackRequest) return;
      hasFullFeedback = true;

      const items = Array.isArray(data.items) ? data.items : [];
      feedbackNextBefore = data.nextBefore || null;

      if (isReset) {
        allFeedbackItems = items;
      } else {
        allFeedbackItems.push(...items);
      }

      renderFilteredAllFeedback();
      updateUnreadBadges();

      loadMoreBtn.hidden = !feedbackNextBefore;
    } catch (err) {
      if (request !== feedbackRequest) return;
      if (isReset) list.replaceChildren(createEmptyCard("反馈读取失败，可刷新重试。"));
      else showToast("更多反馈读取失败，可重新加载");
    } finally {
      if (request === feedbackRequest) loadMoreBtn.disabled = false;
    }
  }

  function renderFilteredAllFeedback() {
    const list = $("allFeedbackList");
    list.innerHTML = "";

    const counts = { all: allFeedbackItems.length, bug: 0, idea: 0, other: 0 };
    allFeedbackItems.forEach((it) => {
      if (counts[it.kind] !== undefined) counts[it.kind]++;
      else counts.other++;
    });

    $("countKindAll").textContent = String(counts.all);
    $("countKindBug").textContent = String(counts.bug);
    $("countKindIdea").textContent = String(counts.idea);
    $("countKindOther").textContent = String(counts.other);

    $("feedbackScope").textContent = `已加载 ${counts.all} 条${feedbackNextBefore ? "，还有更多" : ""} · 已读状态保存在当前浏览器`;
    const readSet = getReadFeedbackIds();
    const unreadOnly = $("unreadOnly").checked;
    const filtered = allFeedbackItems.filter((item) => (activeFeedbackKind === "all" || item.kind === activeFeedbackKind) &&
      (!unreadOnly || !readSet.has(String(item.id))));
    if (!filtered.length) {
      list.replaceChildren(createEmptyCard(unreadOnly ? "当前范围没有未读反馈。" : "当前范围没有反馈。"));
      return;
    }
    filtered.forEach((it) => {
      list.appendChild(createFeedbackCard(it, readSet));
    });
  }

  // --- Campaign Link Studio ---
  function updateCampaignLink() {
    const input = $("campaignRefInput");
    const output = $("campaignUrlOutput");
    const status = $("campaignCopyStatus");

    const ref = String(input.value || "")
      .trim()
      .replace(/\s+/g, "_")
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, "")
      .slice(0, 32);

    if (input.value !== ref) input.value = ref;
    const url = new URL("https://gravityport.azhuilab.com/");
    if (ref) url.searchParams.set("ref", ref);
    output.value = url.href;
    status.textContent = ref ? `将统计为下载来源：${ref}` : "未填写渠道时为普通官网链接。";
  }

  // --- Initialize Dashboard ---
  async function loadGithubSources(report) {
    let github = null;
    try {
      github = await fetchJson("./github-sources.json");
    } catch { /* Keep the independent website statistics available. */ }
    if (statsData === report) {
      githubData = github;
      renderTotalDownloads(github);
      renderGithubSources(github, report.acquisition?.[$("sourceWindow").value]);
    }
  }

  let dashboardRequest = 0;
  async function loadDashboard() {
    const request = ++dashboardRequest;
    const updatedAtEl = $("updatedAt");
    updatedAtEl.parentElement.dataset.state = "loading";
    updatedAtEl.textContent = "正在读取";
    $("refreshButton").disabled = true;

    try {
      const report = await fetchJson("./stats.json");
      if (!report || request !== dashboardRequest) return;
      statsData = report;
      $("reportNotice").hidden = true;
      githubData = undefined;
      $("networkNotice").hidden = true;

      const dateStr = statsData.generatedAt ? formatPacificDateTime(new Date(statsData.generatedAt).getTime()) : "刚刚";
      updatedAtEl.parentElement.dataset.state = "ready";
      updatedAtEl.textContent = dateStr + " PT";

      // Fill version filter options
      const verFilterSelect = $("installVersionFilter");
      const defaultOpt = document.createElement("option");
      defaultOpt.value = "";
      defaultOpt.textContent = "全部版本";
      verFilterSelect.replaceChildren(defaultOpt);
      if (Array.isArray(statsData.rollout)) {
        statsData.rollout.forEach((v) => {
          const opt = document.createElement("option");
          opt.value = v.version;
          opt.textContent = `v${v.version}`;
          verFilterSelect.appendChild(opt);
        });
      }

      verFilterSelect.value = installsVersionFilter;
      renderKpiCards();
      renderTrendChart(statsData.daily);
      renderRollout();
      const period = statsData.acquisition?.[$("sourceWindow").value];
      renderSiteSources(period);
      renderGithubSources(undefined, period);
      loadGithubSources(statsData);

      // Legacy details
      $("legacyDetails").hidden = !statsData.legacy;
      if (statsData.legacy) {
        const legacy = statsData.legacy;
        $("legacyContent").textContent = `10-29 迁移动态覆盖期 (${legacy.coverageStart || "旧期"} 至 ${legacy.coverageEnd || "10-28"})：累计记录 ${number.format(legacy.pageViews || 0)} 次页面访问、${number.format(legacy.desktopDownloads || 0)} 次安装包下载请求、${number.format(legacy.updateDownloads || 0)} 次更新包下载请求。`;
      }

      await Promise.all([loadInstallsPage(), loadRecentFeedback()]);
      updateUnreadBadges();
    } catch (err) {
      if (request !== dashboardRequest) return;
      updatedAtEl.parentElement.dataset.state = "error";
      updatedAtEl.textContent = "读取失败";
      $("reportNotice").hidden = false;
      $("reportNotice").textContent = statsData ? "刷新失败，页面保留上次读取的数据。" : "统计暂不可用，可点击刷新重新读取。";
      if (!statsData) {
        $("activityDate").textContent = "统计数据读取失败";
        renderTotalDownloads(null);
        renderSiteSources(null);
        renderGithubSources(null, null);
        $("activityRows").replaceChildren(createLoadingRow("统计暂不可用", 4));
        $("installTableBody").replaceChildren(createLoadingRow("统计暂不可用"));
        loadRecentFeedback();
      }
    } finally {
      if (request === dashboardRequest) $("refreshButton").disabled = false;
    }
  }

  // --- Event Listeners Setup ---
  function setupEventListeners() {
    $("networkReloginBtn").onclick = () => {
      window.location.reload();
    };

    $("activityWindow").onchange = renderActivityRows;
    $("sourceWindow").onchange = () => {
      const period = statsData?.acquisition?.[$("sourceWindow").value];
      renderSiteSources(period);
      renderGithubSources(githubData, period);
    };

    // Refresh
    $("refreshButton").onclick = () => {
      showToast("正在重新读取数据…");
      loadDashboard();
      if (window.location.hash === "#feedback") {
        loadAllFeedbackPage(true);
      }
    };

    // Table search with debounce
    let searchTimer = null;
    $("installSearchInput").oninput = (e) => {
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(() => {
        installsSearchQuery = e.target.value.trim().toLowerCase();
        installsCurrentPage = 1;
        loadInstallsPage();
      }, 250);
    };

    // Table filters
    $("installVersionFilter").onchange = (e) => {
      installsVersionFilter = e.target.value;
      installsCurrentPage = 1;
      loadInstallsPage();
    };
    $("installPlatformFilter").onchange = (e) => {
      installsPlatformFilter = e.target.value;
      installsCurrentPage = 1;
      loadInstallsPage();
    };

    // Table pagination
    $("installPrevPage").onclick = () => {
      if (installsCurrentPage > 1) {
        installsCurrentPage--;
        loadInstallsPage();
      }
    };
    $("installNextPage").onclick = () => {
      installsCurrentPage++;
      loadInstallsPage();
    };

    $("unreadOnly").onchange = renderFilteredAllFeedback;

    // Feedback kind filters
    document.querySelectorAll("#feedbackFilters .filter-pill").forEach((pill) => {
      pill.onclick = () => {
        document.querySelectorAll("#feedbackFilters .filter-pill").forEach((p) => {
          p.classList.toggle("active", p === pill);
          p.setAttribute("aria-pressed", String(p === pill));
        });
        activeFeedbackKind = pill.dataset.kind;
        renderFilteredAllFeedback();
      };
    });

    // Mark all read
    $("markAllReadBtn").onclick = () => {
      const ids = allFeedbackItems.map((it) => it.id);
      markAllFeedbackAsRead(ids);
      renderFilteredAllFeedback();
      const read = getReadFeedbackIds();
      for (const card of $("recentFeedbackList").querySelectorAll(".feedback-card.unread")) {
        if (!read.has(card.dataset.id)) continue;
        card.classList.remove("unread");
        card.querySelector(".mark-read")?.remove();
      }
      showToast("已将当前加载的反馈标为已读");
    };

    // Load more feedback
    $("loadMoreFeedbackBtn").onclick = () => {
      loadAllFeedbackPage(false);
    };

    // Campaign Link Builder
    $("openLinkBuilderBtn").onclick = openCampaignDialog;
    $("campaignRefInput").oninput = updateCampaignLink;

    document.querySelectorAll(".preset-tag").forEach((btn) => {
      btn.onclick = () => {
        $("campaignRefInput").value = btn.dataset.preset;
        updateCampaignLink();
      };
    });

    $("copyCampaignUrl").onclick = () => {
      const val = $("campaignUrlOutput").value;
      navigator.clipboard?.writeText(val).then(() => {
        showToast("渠道链接已复制到剪贴板");
      }).catch(() => { $("campaignUrlOutput").select(); });
      if (!navigator.clipboard) $("campaignUrlOutput").select();
    };
  }

  // --- Bootstrap ---
  setupEventListeners();
  updateRoute();
  loadDashboard();
})();
