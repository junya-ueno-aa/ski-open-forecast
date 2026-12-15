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

// ---- コース地図（元共有版の描画仕様に準拠） ----
const STATUS_COLOR = {open:"#0e9f5a", closed:"#b6c2cb", unknown:"#9db8cc"};
const LIFT_OPEN = "#e07b24", LIFT_OTHER = "#8a97a3";
const LABEL_ALIAS = {
  "Han-no-ki Slope":"ハンの木", "Kane-no-naru-oka Slope":"鐘の鳴る丘",
  "Uma-no-se Course":"馬の背", "Shirakaba Slope":"白樺",
  "Champion Slope":"チャンピオン", "Karamatsu Slope":"からまつ",
  "Oya-no-hara Slope":"親の原", "Eve Gondola":"イヴゴンドラ",
};
const labelOf = p => p.name ? (LABEL_ALIAS[p.name] ?? p.name) : null;

function openStateOf(r) {
  const c = r.course;
  if (c?.openState) return c.openState;
  const s = `${r.report?.status ?? ""} ${c?.summary ?? ""}`;
  if (s.includes("一部滑走可") || s.includes("一部OPEN")) return "partial";
  if (s.includes("滑走可")) return "all_open";
  if (/オープン前|延期|滑走不可|クローズ/.test(s)) return "closed";
  return "unknown";
}
function matchedNames(text, pistes, type, explicit) {
  if (explicit?.length) return new Set(explicit);
  const tokens = (text ?? "").split(/[、,]/).map(s => s.trim()).filter(Boolean);
  const out = new Set();
  for (const p of pistes) {
    if (p.type !== type || !p.name) continue;
    const label = labelOf(p);
    if (tokens.some(t => t.includes(label) || label.includes(t) ||
        t.includes(p.name) || p.name.includes(t))) out.add(p.name);
  }
  return out;
}
function featureStatus(p, state, openCourses, openLifts) {
  if (state === "unknown") return "unknown";
  if (state === "closed") return "closed";
  if (p.type === "lift") {
    if (!openLifts.size || !p.name) return "unknown";
    return openLifts.has(p.name) ? "open" : "closed";
  }
  if (state === "all_open") return "open";
  if (!p.name) return "unknown";
  return openCourses.has(p.name) ? "open" : "closed";
}
const lerpW = (z, w11, w14, w16) => z <= 14
  ? w11 + (w14 - w11) * (z - 11) / 3
  : w14 + (w16 - w14) * (z - 14) / 2;

function mapModel(r, pistes) {
  const c = r.course ?? {};
  const state = openStateOf(r);
  const openCourses = matchedNames(c.openCourses, pistes, "piste", c.mapOpenCourses);
  const openLifts = matchedNames(c.openLifts, pistes, "lift", c.mapOpenLifts);
  const feats = pistes.map(p => ({...p, label: labelOf(p),
    status: featureStatus(p, state, openCourses, openLifts)}));
  return {state, feats,
    openCourseLabels: [...new Set(feats.filter(f => f.type !== "lift" && f.status === "open" && f.label).map(f => f.label))].sort((a,b)=>a.localeCompare(b,"ja")),
    openLiftLabels: [...new Set(feats.filter(f => f.type === "lift" && f.status === "open" && f.label).map(f => f.label))].sort((a,b)=>a.localeCompare(b,"ja"))};
}

function mapSvg(r, pistes, model) {
  if (!pistes?.length) return `<div class="map-fallback">地図を表示できませんでした。下のコース・リフト一覧をご覧ください。</div>`;
  const pts = pistes.flatMap(p => p.points);
  const lons = pts.map(p => p[0]), lats = pts.map(p => p[1]);
  const [x0,x1,y0,y1] = [Math.min(...lons),Math.max(...lons),Math.min(...lats),Math.max(...lats)];
  const center = [(x0+x1)/2, (y0+y1)/2];
  const spanLon = Math.max(x1-x0, 0.004);
  const zoom = Math.min(15, Math.max(11,
    Math.floor(Math.log2((360*360)/(512*spanLon*1.15)))));
  const W = 360, H = 320, world = 512 * 2**zoom;
  const merc = lat => Math.log(Math.tan(Math.PI/4 + lat*Math.PI/360));
  const cx = (center[0]+180)/360*world, cy = (1-merc(center[1])/Math.PI)/2*world;
  const sx = lon => (lon+180)/360*world - cx + W/2;
  const sy = lat => (1-merc(lat)/Math.PI)/2*world - cy + H/2;
  // OSMタイル背景（元はHatchMapsタイル。淡色タイルで代替）
  const tiles = [];
  const tz = zoom, n = 2**tz, tilePx = world/n;
  const tx0 = Math.floor((cx-W/2)/tilePx), tx1 = Math.floor((cx+W/2)/tilePx);
  const ty0 = Math.floor((cy-H/2)/tilePx), ty1 = Math.floor((cy+H/2)/tilePx);
  for (let tx=tx0; tx<=tx1; tx++) for (let ty=ty0; ty<=ty1; ty++) {
    if (ty<0||ty>=n) continue;
    const wx=((tx%n)+n)%n;
    tiles.push(`<image class="tile" href="https://tile.openstreetmap.org/${tz}/${wx}/${ty}.png" x="${(tx*tilePx-cx+W/2).toFixed(1)}" y="${(ty*tilePx-cy+H/2).toFixed(1)}" width="${tilePx}" height="${tilePx}"/>`);
  }
  const dark = typeof matchMedia !== "undefined" && matchMedia("(prefers-color-scheme: dark)").matches;
  const pathD = p => p.points.map((pt,i)=>`${i?"L":"M"}${sx(pt[0]).toFixed(1)},${sy(pt[1]).toFixed(1)}`).join("");
  const stateWord = f => f.status==="unknown" ? "状況未確認"
    : f.type==="lift" ? (f.status==="open"?"稼働中":"運休")
    : (f.status==="open"?"滑走可":"滑走不可");
  const line = (f, stroke, width, opacity, dash="") =>
    `<path d="${pathD(f)}" fill="none" stroke="${stroke}" stroke-width="${width.toFixed(2)}" stroke-opacity="${opacity}"${dash} stroke-linecap="round" stroke-linejoin="round"><title>${esc(f.label ?? (f.type==="lift"?"リフト":"コース"))}：${stateWord(f)}</title></path>`;
  const L = [];
  const openPistes = model.feats.filter(f=>f.type!=="lift"&&f.status==="open");
  const otherPistes = model.feats.filter(f=>f.type!=="lift"&&f.status!=="open");
  const openLifts = model.feats.filter(f=>f.type==="lift"&&f.status==="open");
  const otherLifts = model.feats.filter(f=>f.type==="lift"&&f.status!=="open");
  for (const f of openPistes) L.push(line(f, dark?"#06263f":"#ffffff", lerpW(zoom,8,12,16), 0.9));
  for (const f of otherPistes) L.push(line(f, STATUS_COLOR[f.status], lerpW(zoom,1.8,3,5), 0.55));
  for (const f of openPistes) L.push(line(f, STATUS_COLOR.open, lerpW(zoom,4.5,7,10), 1));
  const lw = lerpW(zoom,3,4.5,6), ow = lerpW(zoom,1.2,2,3);
  for (const f of otherLifts) L.push(line(f, LIFT_OTHER, ow, 0.6, ` stroke-dasharray="${(2*ow).toFixed(1)} ${(1.5*ow).toFixed(1)}"`));
  for (const f of openLifts) L.push(line(f, LIFT_OPEN, lw, 1, ` stroke-dasharray="${(2*lw).toFixed(1)} ${(1.2*lw).toFixed(1)}"`));
  // ラベル（線中央・open優先で衝突間引き）
  const labeled = model.feats.filter(f=>f.label)
    .sort((a,b)=>(b.status==="open")-(a.status==="open"));
  const placed = [], labels = [], seen = new Set();
  for (const f of labeled) {
    if (seen.has(f.label)) continue;
    const mid = f.points[Math.floor(f.points.length/2)];
    const a = f.points[Math.max(0,Math.floor(f.points.length/2)-1)], b = f.points[Math.min(f.points.length-1,Math.floor(f.points.length/2)+1)];
    let ang = Math.atan2(sy(b[1])-sy(a[1]), sx(b[0])-sx(a[0]))*180/Math.PI;
    if (ang>90) ang-=180; if (ang<-90) ang+=180;
    const fs = f.status==="open"?13:10, w = f.label.length*fs, x=sx(mid[0]), y=sy(mid[1]);
    if (x<0||x>W||y<0||y>H) continue;
    if (placed.some(q=>Math.abs(q.x-x)<(q.w+w)/2 && Math.abs(q.y-y)<fs)) continue;
    placed.push({x,y,w}); seen.add(f.label);
    const fill = f.status==="open"
      ? (f.type==="lift" ? (dark?"#f5a65b":"#b95d10") : (dark?"#3ecf8e":"#0b7a44"))
      : (dark?"#93aec2":"#5f7a8f");
    labels.push(`<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${fs}" fill="${fill}" text-anchor="middle" dominant-baseline="middle" transform="rotate(${ang.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)})" style="paint-order:stroke" stroke="${dark?"#0a1a28":"#ffffff"}" stroke-width="3">${esc(f.label)}</text>`);
  }
  return `<svg class="map" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" role="img" aria-label="コース地図">${tiles.join("")}${L.join("")}${labels.join("")}<text class="attrib" x="${W-4}" y="${H-4}" text-anchor="end">© OpenStreetMap contributors</text></svg>
  <div class="legend"><span><i class="lg-open"></i>滑走可</span><span><i class="lg-closed"></i>滑走不可</span><span><i class="lg-unknown"></i>個別状況未確認</span><span><i class="lg-lift"></i>稼働リフト（破線）</span></div>`;
}

function bannerHtml(model) {
  if (model.state === "closed")
    return `<div class="banner closed">現在は全コース滑走不可です（地図はグレー表示）</div>`;
  if (model.state === "unknown") return "";
  if (model.state === "partial" && !model.openCourseLabels.length)
    return `<div class="banner warn">一部滑走可ですが、地図上のコース名と照合できていません。下の公式発表をご確認ください。</div>`;
  const courses = model.state === "all_open" ? "全コース" : model.openCourseLabels.join("、");
  return `<div class="banner ok"><b class="b-open">滑走可（地図の緑）:</b> ${esc(courses)}${model.openLiftLabels.length
    ? `　<b class="b-lift">稼働リフト（オレンジ破線）:</b> ${esc(model.openLiftLabels.join("、"))}` : ""}</div>`;
}

function chipsHtml(model, type, heading) {
  const byLabel = new Map();
  for (const f of model.feats) {
    if (f.type !== type || !f.label) continue;
    const cur = byLabel.get(f.label);
    if (!cur || f.status === "open") byLabel.set(f.label, f.status);
  }
  if (!byLabel.size) return "";
  const rank = {open:0, unknown:1, closed:2};
  const items = [...byLabel.entries()]
    .sort((a,b)=>rank[a[1]]-rank[b[1]] || a[0].localeCompare(b[0],"ja"));
  return `<h3 class="chip-head">${heading}</h3><ul class="chips">${items.map(([label,st])=>{
    const dot = st==="open" && type==="lift" ? LIFT_OPEN : STATUS_COLOR[st];
    const word = st==="unknown"?"状況未確認":type==="lift"?(st==="open"?"稼働中":"運休"):(st==="open"?"滑走可":"滑走不可");
    return `<li class="chip ${st}${type==="lift"?" lift":""}"><i style="background:${dot}"></i>${esc(label)}<span class="sr-only">（${word}）</span></li>`;
  }).join("")}</ul>`;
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
    const model = mapModel(r, pistes[r.id] ?? []);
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
      <button class="toggle" aria-expanded="false" aria-label="${esc(r.name)}の詳細を開く" data-name="${esc(r.name)}">コース地図・詳細 ▼</button>
      <div class="detail" hidden>
        ${bannerHtml(model)}
        ${mapSvg(r, pistes[r.id], model)}
        ${!(pistes[r.id] ?? []).some(x=>x.type!=="lift"&&x.name) ? `<p class="noname">このスキー場は地図データにコース名が登録されていないため、コース名の個別表示はできません。</p>` : ""}
        ${chipsHtml(model, "piste", "コース")}
        ${chipsHtml(model, "lift", "リフト")}
        ${c?.openCourses ? `<p>滑走可能コース: ${esc(c.openCourses)}</p>` : ""}
        ${c?.openLifts ? `<p>稼働リフト: ${esc(c.openLifts)}</p>` : ""}
        ${c?.officialNote ? `<p>${esc(c.officialNote)}</p>` : ""}
        ${rep.seasonText ? `<p>営業期間: ${esc(rep.seasonText)}</p>` : ""}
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
      btn.setAttribute("aria-label", `${btn.dataset.name}の詳細を${open ? "閉じる" : "開く"}`);
      btn.textContent = open ? "詳細を閉じる ▲" : "コース地図・詳細 ▼";
    });
  });
  // 栂池高原のみ初期展開（元共有版と同じ）
  const first = document.querySelector(".toggle");
  if (first && resorts[0]?.id === "tsugaike") first.click();
}
main().catch(e => {
  document.getElementById("updated").textContent = "データの読み込みに失敗しました: " + e.message;
});
