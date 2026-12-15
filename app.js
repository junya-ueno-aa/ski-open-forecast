"use strict";
const esc = s => String(s ?? "").replace(/[&<>"']/g,
  c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmtDate = iso => {
  // 閲覧者のタイムゾーンによらず日本時間で表示する
  const parts = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo", month: "numeric", day: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = t => parts.find(p => p.type === t)?.value ?? "";
  return `${get("month")}月${get("day")}日 ${get("hour")}:${get("minute")}`;
};
const WD = ["日","月","火","水","木","金","土"];
const statusClass = s => !s ? "closed"
  : s.includes("滑走可") && !s.includes("一部") ? "open"
  : s.includes("一部") ? "partial" : "closed";
const isSkiable = s => !!s && s.includes("滑走可");

function mapSvg(pistes, course) {
  if (!pistes || !pistes.length) return "";
  const pts = pistes.flatMap(p => p.points);
  const lons = pts.map(p => p[0]), lats = pts.map(p => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...lons), Math.max(...lons),
                            Math.min(...lats), Math.max(...lats)];
  const W = 320, H = 220, pad = 10;
  const sx = v => pad + (v - x0) / ((x1 - x0) || 1) * (W - 2 * pad);
  const sy = v => H - pad - (v - y0) / ((y1 - y0) || 1) * (H - 2 * pad);
  const openText = `${course?.openCourses ?? ""} ${course?.openLifts ?? ""}`;
  const path = (p, stroke, width, dash="") => {
    const d = p.points.map((pt, i) =>
      `${i ? "L" : "M"}${sx(pt[0]).toFixed(1)},${sy(pt[1]).toFixed(1)}`).join("");
    return `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}"${dash} stroke-linecap="round" stroke-linejoin="round"><title>${esc(p.name ?? "")}</title></path>`;
  };
  const layers = [];
  // 滑走不可コース（灰）→ 稼働リフト（橙破線）→ 滑走可コース（白縁取り＋太い緑）
  for (const p of pistes) if (p.type !== "lift" && !(p.name && openText.includes(p.name)))
    layers.push(path(p, "#9aa7b1", 2));
  for (const p of pistes) if (p.type === "lift")
    layers.push(path(p, "#f08c00", 2, ' stroke-dasharray="5 3"'));
  for (const p of pistes) if (p.type !== "lift" && p.name && openText.includes(p.name)) {
    layers.push(path(p, "#ffffff", 7));
    layers.push(path(p, "#1e9e4a", 4));
  }
  return `<svg class="map" viewBox="0 0 ${W} ${H}" role="img" aria-label="コース地図">${layers.join("")}</svg>
  <div class="legend"><span><i class="lg-open"></i>滑走可コース</span>
  <span><i class="lg-closed"></i>滑走不可</span><span><i class="lg-lift"></i>リフト</span></div>`;
}

function chips(text) {
  if (!text) return "";
  return `<div class="chips">${text.split(/[、,]/).map(s => s.trim()).filter(Boolean)
    .map(s => `<span class="chip on">${esc(s)}</span>`).join("")}</div>`;
}

async function main() {
  const [data, pistes] = await Promise.all([
    fetch("data.json").then(r => r.json()),
    fetch("pistes.json").then(r => r.ok ? r.json() : {}).catch(() => ({})),
  ]);
  document.getElementById("title").textContent =
    `${fmtDate(data.updatedAt).split(" ")[0]} スキー場の雪情報`;
  document.getElementById("updated").textContent =
    `${fmtDate(data.updatedAt)} 時点（毎朝自動更新）`;

  const resorts = data.resorts;
  const totals = resorts.map(r =>
    (r.report?.forecast ?? []).reduce((a, f) => a + (f.snowfallCm || 0), 0));
  // 降雪バーは8場共通目盛り
  const barMax = Math.max(10, ...resorts.flatMap(r =>
    (r.report?.forecast ?? []).map(f => f.snowfallCm || 0)));
  const deepest = resorts.reduce((best, r) =>
    (r.report?.depthCm ?? -1) > (best?.report?.depthCm ?? -1) ? r : best, null);
  const snowiestIdx = totals.indexOf(Math.max(...totals));
  const skiableCount = resorts.filter(r => isSkiable(r.report?.status)).length;
  document.getElementById("summary").innerHTML = `
    <div><span class="label">積雪が一番多い</span><b>${deepest?.report?.depthCm != null
      ? `${esc(deepest.name)} ${deepest.report.depthCm}cm` : "—"}</b></div>
    <div><span class="label">7日間で一番降る</span><b>${esc(resorts[snowiestIdx].name)} ${totals[snowiestIdx]}cm</b></div>
    <div><span class="label">滑走できるスキー場</span><b>${skiableCount}/${resorts.length}</b></div>`;

  const todayStr = new Date().toDateString();
  document.getElementById("board").innerHTML = resorts.map((r, i) => {
    const rep = r.report ?? {};
    const fc = rep.forecast ?? [];
    const c = r.course;
    const status = rep.status ?? c?.summary ?? "—";
    const mf = r.modelForecast?.forecast ?? [];
    const med = mf.reduce((a, f) => a + f.snowfallCm, 0);
    const lo = mf.reduce((a, f) => a + (f.snowfallMinCm ?? f.snowfallCm), 0);
    const hi = mf.reduce((a, f) => a + (f.snowfallMaxCm ?? f.snowfallCm), 0);
    return `<section class="card">
      <div class="card-head">
        <h2>${esc(r.name)}<span class="place">${esc(r.area)}｜標高 ${esc(r.elevation)}</span></h2>
        <span class="pill ${statusClass(rep.status)}">${esc(status)}</span>
      </div>
      <div class="stats">
        <div><div class="depth">${rep.depthCm ?? "—"}${rep.depthCm != null ? "<small>cm</small>" : ""}</div>
        <div class="depth-label">積雪</div></div>
        <div class="substats">
          <span class="label">過去24時間降雪</span><span>${rep.past24Cm ?? "—"}${rep.past24Cm != null ? "cm" : ""}</span>
          <span class="label">雪質</span><span>${esc(rep.snowQuality ?? "—")}</span>
          <span class="label">7日間降雪予報</span><span class="total">${totals[i]}cm</span>
        </div>
      </div>
      <div class="forecast">${fc.map(f => {
        const d = new Date(f.date + "T00:00:00");
        const cls = ["day", (d.getDay() === 0 || d.getDay() === 6) ? "weekend" : "",
                     d.toDateString() === todayStr ? "today" : ""].join(" ");
        return `<div class="${cls}"><div class="cm">${f.snowfallCm}</div>
          <div class="bar" style="height:${Math.max(2, (f.snowfallCm || 0) / barMax * 64)}px"></div>
          <div class="date">${d.getMonth()+1}/${d.getDate()}(${WD[d.getDay()]})</div></div>`;
      }).join("")}</div>
      ${c?.summary ? `<p class="official">${esc(c.summary)}（${esc(c.updatedAt)}確認）</p>` : ""}
      ${r.stale ? `<p class="note"><span class="pill stale">取得失敗・前回データ（${rep.fetchedAt ? fmtDate(rep.fetchedAt) : "時点不明"}）</span></p>` : ""}
      ${r.forecastSource === "open-meteo" ? `<p class="note">降雪予報: 複数モデル中央値（tenki.jpにスキー場ページなし）</p>` : ""}
      <button class="toggle" aria-expanded="false">コース地図・詳細 ▼</button>
      <div class="detail" hidden>
        ${(c?.openCourses || c?.openLifts) ? `<div class="banner">
          ${c.openCourses ? `滑走可: ${esc(c.openCourses)}<br>` : ""}
          ${c.openLifts ? `稼働リフト: ${esc(c.openLifts)}` : ""}</div>` : ""}
        ${mapSvg(pistes[r.id], c)}
        ${c?.openCourses ? `<h3>滑走可コース</h3>${chips(c.openCourses)}` : ""}
        ${c?.openLifts ? `<h3>稼働リフト</h3>${chips(c.openLifts)}` : ""}
        ${c?.officialNote ? `<p>${esc(c.officialNote)}</p>` : ""}
        <h3>7日間予報</h3>
        <ul class="week">${fc.map(f => {
          const d = new Date(f.date + "T00:00:00");
          const range = (f.snowfallMaxCm != null && f.snowfallMaxCm - (f.snowfallMinCm ?? 0) >= 5)
            ? `（モデル幅 ${f.snowfallMinCm}〜${f.snowfallMaxCm}cm）` : "";
          return `<li><span class="d">${d.getMonth()+1}/${d.getDate()}(${WD[d.getDay()]})</span>
            <span class="w">${esc(f.weather)} ${f.high ?? "—"}/${f.low ?? "—"}℃</span>
            <span>降雪 ${f.snowfallCm}cm${range}</span></li>`;
        }).join("")}</ul>
        ${mf.length ? `<p>${r.forecastSource === "open-meteo"
          ? "7日間降雪（複数モデル中央値）" : "参考: 複数モデル中央値の7日間降雪"}:
          <b>${med}cm</b>（モデル幅 ${lo}〜${hi}cm、${esc((r.modelForecast.modelsUsed ?? []).join("・"))}、標高${r.modelForecast.elevM}m補正）</p>` : ""}
        ${rep.seasonText ? `<p><b>営業期間:</b> ${esc(rep.seasonText)}</p>` : ""}
        ${r.officialSnippet?.length ? `<p><b>公式サイトの見出し:</b> ${r.officialSnippet.map(esc).join("／")}</p>` : ""}
        <p class="links"><a href="${esc(r.officialUrl)}" target="_blank" rel="noopener">公式サイト</a>
        ｜<a href="${esc(r.tenkiUrl)}" target="_blank" rel="noopener">tenki.jp</a>
        ${c?.sourceUrl ? `｜<a href="${esc(c.sourceUrl)}" target="_blank" rel="noopener">公式発表</a>` : ""}</p>
      </div>
    </section>`;
  }).join("");

  document.querySelectorAll(".toggle").forEach(btn => {
    btn.addEventListener("click", () => {
      const detail = btn.nextElementSibling;
      const open = detail.hidden;
      detail.hidden = !open;
      btn.setAttribute("aria-expanded", String(open));
      btn.textContent = open ? "コース地図・詳細 ▲" : "コース地図・詳細 ▼";
    });
  });
}
main().catch(e => {
  document.getElementById("updated").textContent = "データの読み込みに失敗しました: " + e.message;
});
