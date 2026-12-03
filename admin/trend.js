// The SVG and the native range input share the same plot bounds and day index.
const metrics = [
  { key: "activeInstalls", label: "日活", path: "path-active" },
  { key: "firstLaunches", label: "新增", path: "path-first" },
  { key: "desktopDownloads", label: "官网下载", path: "path-downloads" },
  { key: "pageViews", label: "官网访问", path: "path-views" },
];
const fmt = new Intl.NumberFormat("zh-CN");

function svgNode(type, attributes, text) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", type);
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
  if (text !== undefined) el.textContent = text;
  return el;
}

export function setupTrendChart() {
  const container = document.getElementById("trendChartContainer");
  const svg = document.getElementById("mainTrendSvg");
  const slider = document.getElementById("chartDay");
  const tooltip = document.getElementById("chartTooltip");
  const buttons = Array.from(document.querySelectorAll("#chartLegend button"));
  const selected = new Set(buttons.filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.dataset.metric));
  let days = [];
  let showDay = false;
  let left = 36, right = 0;
  let guide;
  const x = (i) => days.length === 1 ? (left + right) / 2 : left + i * (right - left) / Math.max(1, days.length - 1);

  function readDay() {
    const i = Number(slider.value);
    const day = days[i];
    if (!day || !guide) return;
    const values = metrics.filter((m) => selected.has(m.key)).map((m) => [
      m.label, fmt.format(day[m.key] || 0) + (m.key === "desktopDownloads" && day.suspectDownloads ? "（疑似异常）" : ""),
    ]);
    slider.setAttribute("aria-valuetext", [day.date, ...values.map(([name, count]) => name + " " + count)].join("，"));
    tooltip.hidden = !showDay;
    guide.setAttribute("visibility", showDay ? "visible" : "hidden");
    if (!showDay) return;
    guide.setAttribute("x1", x(i));
    guide.setAttribute("x2", x(i));
    const date = document.createElement("div");
    date.className = "tooltip-date";
    date.textContent = day.date + " PT";
    tooltip.replaceChildren(date);
    for (const [label, value] of values) {
      const row = document.createElement("div");
      const term = document.createElement("span");
      const count = document.createElement("strong");
      row.className = "tooltip-row";
      term.textContent = label;
      count.textContent = value;
      row.append(term, count);
      tooltip.append(row);
    }
    const available = container.clientWidth - tooltip.offsetWidth;
    tooltip.style.left = Math.max(0, Math.min(available, x(i) < container.clientWidth / 2 ? x(i) + 12 : x(i) - tooltip.offsetWidth - 12)) + "px";
  }

  function draw() {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (!width || !height) return;
    svg.replaceChildren();
    tooltip.hidden = true;
    if (!days.length) return;
    const peak = Math.max(1, ...days.flatMap((day) => [...selected].map((key) => day[key] || 0)));
    const order = 10 ** Math.floor(Math.log10(peak / 4));
    const step = Math.max(1, ([1, 2, 2.5, 5, 10].find((n) => 4 * n * order >= peak) || 10) * order);
    const ceiling = step * 4;
    left = Math.max(28, fmt.format(ceiling).length * 7 + 9);
    right = width - 20;
    const top = 12, bottom = height - 26;
    const y = (n) => bottom - n * (bottom - top) / ceiling;
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    for (let i = 0; i <= 4; i++) {
      const val = step * i;
      svg.append(svgNode("line", { class: "chart-grid-line", x1: left, x2: right, y1: y(val), y2: y(val) }),
        svgNode("text", { class: "chart-axis-text", x: left - 6, y: y(val) + 4, "text-anchor": "end" }, fmt.format(val)));
    }
    const ticks = Math.min(days.length, 6);
    for (let i = 0; i < ticks; i++) {
      const idx = Math.round(i * (days.length - 1) / Math.max(1, ticks - 1));
      svg.append(svgNode("text", { class: "chart-axis-text", x: x(idx), y: height - 4, "text-anchor": "middle" }, days[idx].date.slice(5).replace("-", "/")));
    }
    for (const metric of [...metrics].reverse()) {
      if (!selected.has(metric.key)) continue;
      const points = days.map((day, i) => x(i).toFixed(1) + "," + y(day[metric.key] || 0).toFixed(1));
      svg.append(svgNode("path", { class: metric.path, d: "M " + points.join(" L ") }));
      const end = days.at(-1);
      svg.append(svgNode("circle", { class: "end-point " + metric.path, cx: x(days.length - 1), cy: y(end[metric.key] || 0), r: 2.5 }));
    }
    guide = svgNode("line", { class: "chart-hover-line", y1: top, y2: bottom, visibility: "hidden" });
    svg.append(guide);
    readDay();
  }

  for (const btn of buttons) btn.addEventListener("click", () => {
    const key = btn.dataset.metric;
    if (selected.size === 1 && selected.has(key)) return;
    if (selected.has(key)) selected.delete(key);
    else selected.add(key);
    for (const item of buttons) {
      const active = selected.has(item.dataset.metric);
      item.classList.toggle("active", active);
      item.setAttribute("aria-pressed", String(active));
      item.setAttribute("aria-disabled", String(active && selected.size === 1));
    }
    draw();
  });
  function point(event) {
    if (!days.length || right <= left) return;
    const position = (event.clientX - container.getBoundingClientRect().left - left) / (right - left);
    slider.value = String(Math.round(Math.min(1, Math.max(0, position)) * (days.length - 1)));
    showDay = true;
    readDay();
  }
  container.addEventListener("pointermove", point);
  container.addEventListener("pointerdown", point);
  container.addEventListener("pointerleave", () => {
    showDay = slider.matches(":focus-visible");
    readDay();
  });
  document.addEventListener("pointerdown", (event) => {
    if (showDay && !container.contains(event.target)) { showDay = false; readDay(); }
  });
  slider.addEventListener("input", () => { showDay = true; readDay(); });
  slider.addEventListener("focus", () => { showDay = true; readDay(); });
  slider.addEventListener("blur", () => { showDay = false; readDay(); });
  slider.addEventListener("keydown", (event) => { if (event.key === "Escape") { showDay = false; readDay(); } });
  new ResizeObserver(draw).observe(container);
  return (daily) => {
    days = daily || [];
    slider.disabled = !days.length;
    slider.max = String(Math.max(0, days.length - 1));
    slider.value = slider.max;
    showDay = false;
    draw();
  };
}
