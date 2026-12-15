"use strict";
const esc = s => String(s ?? "").replace(/[&<>"']/g,
  c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmtDate = iso => {
  const d = new Date(iso);
  return `${d.getMonth()+1}月${d.getDate()}日 ${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`;
};
const statusClass = s => !s ? "closed"
  : s.includes("滑走可") && !s.includes("一部") ? "open"
  : s.includes("一部") ? "partial" : "closed";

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
  const paths = pistes.map(p => {
    const d = p.points.map((pt, i) =>
      `${i ? "L" : "M"}${sx(pt[0]).toFixed(1)},${sy(pt[1]).toFixed(1)}`).join("");
    const isLift = p.type === "lift";
    const isOpen = p.name && openText.includes(p.name);
    const stroke = isLift ? "#f08c00" : isOpen ? "#1e9e4a" : "#9aa7b1";
    const width = !isLift && isOpen ? 4 : 2;
    const dash = isLift ? ' stroke-dasharray="5 3"' : "";
    return `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}"${dash} stroke-linecap="round"><title>${esc(p.name ?? "")}</title></path>`;
  }).join("");
  return `<svg class="map" viewBox="0 0 ${W} ${H}" role="img" aria-label="コース地図">${paths}</svg>`;
}

async function main() {
  const [data, pistes] = await Promise.all([
    fetch("data.json").then(r => r.json()),
    fetch("pistes.json").then(r => r.ok ? r.json() : {}).catch(() => ({})),
  ]);
  document.getElementById("updated").textContent =
    `更新: ${fmtDate(data.updatedAt)} 時点（毎朝自動更新）`;
  document.getElementById("board").innerHTML = data.resorts.map(r => {
    const rep = r.report ?? {};
    const fc = rep.forecast ?? [];
    const total = fc.reduce((a, f) => a + (f.snowfallCm || 0), 0);
    const max = Math.max(10, ...fc.map(f => f.snowfallCm || 0));
    const c = r.course;
    const status = rep.status ?? c?.summary ?? "—";
    return `<section class="card">
      <h2>${esc(r.name)}</h2>
      <p class="formal">${esc(r.formalName)}｜${esc(r.area)}｜標高 ${esc(r.elevation)}</p>
      <div class="badges">
        <span class="badge ${statusClass(rep.status)}">${esc(status)}</span>
        ${rep.snowQuality ? `<span class="badge">雪質 ${esc(rep.snowQuality)}</span>` : ""}
        ${r.stale ? `<span class="badge stale">取得失敗・前回データ（${rep.fetchedAt ? fmtDate(rep.fetchedAt) : "時点不明"}）</span>` : ""}
        ${r.forecastSource === "open-meteo" ? `<span class="badge">降雪予報: 複数モデル中央値</span>` : ""}
      </div>
      <div class="big">
        <div><b>${rep.depthCm ?? "—"}${rep.depthCm != null ? "cm" : ""}</b><span>積雪</span></div>
        <div><b>${rep.past24Cm ?? "—"}${rep.past24Cm != null ? "cm" : ""}</b><span>過去24時間降雪</span></div>
        <div><b>${total}cm</b><span>7日間降雪予報</span></div>
      </div>
      <div class="forecast">${fc.map(f => {
        const d = new Date(f.date + "T00:00:00");
        const range = (f.snowfallMaxCm != null && f.snowfallMaxCm - (f.snowfallMinCm ?? 0) >= 5)
          ? `<div>${f.snowfallMinCm}〜${f.snowfallMaxCm}</div>` : "";
        return `<div class="day"><div class="cm">${f.snowfallCm}</div>${range}
          <div class="bar" style="height:${Math.max(2, f.snowfallCm / max * 56)}px"></div>
          <div>${d.getMonth()+1}/${d.getDate()}</div><div>${esc(f.weather)}</div>
          <div>${f.high ?? "—"}/${f.low ?? "—"}℃</div></div>`;
      }).join("")}</div>
      ${r.modelForecast?.forecast?.length ? (() => {
        const mf = r.modelForecast.forecast;
        const med = mf.reduce((a, f) => a + f.snowfallCm, 0);
        const lo = mf.reduce((a, f) => a + (f.snowfallMinCm ?? f.snowfallCm), 0);
        const hi = mf.reduce((a, f) => a + (f.snowfallMaxCm ?? f.snowfallCm), 0);
        const label = r.forecastSource === "open-meteo" ? "7日間降雪（複数モデル中央値）" : "参考: 複数モデル中央値の7日間降雪";
        return `<p class="detail"><b>${label}:</b> ${med}cm（モデル幅 ${lo}〜${hi}cm、${esc((r.modelForecast.modelsUsed ?? []).join("・"))}、標高${r.modelForecast.elevM}m補正）</p>`;
      })() : ""}
      ${c?.summary ? `<p class="detail"><b>公式発表:</b> ${esc(c.summary)}（${esc(c.updatedAt)}確認）</p>` : ""}
      ${c?.openCourses ? `<p class="detail"><b>滑走可コース:</b> ${esc(c.openCourses)}</p>` : ""}
      ${c?.openLifts ? `<p class="detail"><b>稼働リフト:</b> ${esc(c.openLifts)}</p>` : ""}
      ${c?.officialNote ? `<p class="detail">${esc(c.officialNote)}</p>` : ""}
      ${r.officialSnippet?.length ? `<p class="detail"><b>公式サイトの見出し:</b> ${r.officialSnippet.map(esc).join("／")}</p>` : ""}
      ${rep.seasonText ? `<p class="detail"><b>営業期間:</b> ${esc(rep.seasonText)}</p>` : ""}
      ${mapSvg(pistes[r.id], c)}
      <p class="links"><a href="${esc(r.officialUrl)}" target="_blank" rel="noopener">公式サイト</a>
      ｜<a href="${esc(r.tenkiUrl)}" target="_blank" rel="noopener">tenki.jp</a></p>
    </section>`;
  }).join("");
}
main().catch(e => {
  document.getElementById("updated").textContent = "データの読み込みに失敗しました: " + e.message;
});
