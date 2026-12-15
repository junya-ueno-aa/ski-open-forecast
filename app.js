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
const labelOf = p => p.label ?? null;

function openStateOf(r) {
  const c = r.course;
  if (c?.openState) return c.openState;
  const s = `${c?.summary ?? ""}`;
  if (s.includes("一部滑走可") || s.includes("一部OPEN")) return "partial";
  if (/^滑走可/.test(s)) return "all_open";
  if (/オープン前|延期|滑走不可|クローズ/.test(s)) return "closed";
  return "unknown";
}
function matchedNames(text, pistes, type, explicit) {
  return new Set(explicit ?? []);
}
function featureStatus(p, state, openCourses, openLifts) {
  if (state === "unknown") return "unknown";
  if (state === "closed") return "closed";
  if (p.kind === "lift") {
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

function uniqueNamed(feats, kind) {
  const byLabel = new Map();
  for (const f of feats) {
    if (f.kind !== kind || !f.label) continue;
    const cur = byLabel.get(f.label);
    if (!cur || f.status === "open") byLabel.set(f.label, f.status);
  }
  const rank = {open:0, unknown:1, closed:2};
  return [...byLabel.entries()]
    .sort((a,b)=>rank[a[1]]-rank[b[1]] || a[0].localeCompare(b[0],"ja"));
}
function mapModel(r, pistes) {
  const c = r.course ?? {};
  const state = openStateOf(r);
  const feats0 = pistes?.features ?? [];
  const openCourses = matchedNames(null, feats0, "piste", c.mapOpenCourses);
  const openLifts = matchedNames(null, feats0, "lift", c.mapOpenLifts);
  const feats = feats0.map(p => ({...p, label: labelOf(p),
    status: featureStatus(p, state, openCourses, openLifts)}));
  return {state, feats,
    openCourseLabels: uniqueNamed(feats,"piste").filter(([,st])=>st==="open").map(([l])=>l),
    openLiftLabels: uniqueNamed(feats,"lift").filter(([,st])=>st==="open").map(([l])=>l)};
}

// ---- インタラクティブ地図（Leaflet: ドラッグ/ピンチ/ホイールズーム可） ----
const pendingMaps = new Map();
const legendHtml = () => `<div class="legend"><span><i class="lg-open"></i>滑走可</span><span><i class="lg-closed"></i>滑走不可</span><span><i class="lg-unknown"></i>個別状況未確認</span><span><i class="lg-lift"></i>稼働リフト（破線）</span></div>`;
function mapHtml(r, pistes, model) {
  if (!pistes?.features?.length) return `<div class="map-fallback">地図を表示できませんでした。下のコース・リフト一覧をご覧ください。</div>${legendHtml()}`;
  pendingMaps.set(r.id, {r, pistes, model});
  return `<div class="map" id="map-${esc(r.id)}" role="application" aria-label="${esc(r.name)}コース地図（ドラッグで移動、ピンチ・ホイールで拡大縮小）"></div>${legendHtml()}`;
}
const stateWord = f => f.status==="unknown" ? "状況未確認"
  : f.kind==="lift" ? (f.status==="open"?"稼働中":"運休")
  : (f.status==="open"?"滑走可":"滑走不可");

function initMap(id) {
  const entry = pendingMaps.get(id);
  const el = document.getElementById(`map-${id}`);
  if (!entry || !el || el.dataset.initialized) return;
  if (typeof L === "undefined") {
    el.outerHTML = `<div class="map-fallback">地図を表示できませんでした。下のコース・リフト一覧をご覧ください。</div>`;
    return;
  }
  el.dataset.initialized = "1";
  const {pistes, model} = entry;
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  const map = L.map(el, {
    zoomControl: true, dragging: true, scrollWheelZoom: true,
    touchZoom: true, doubleClickZoom: true, boxZoom: true, keyboard: true,
    minZoom: 11, maxZoom: 18, zoomSnap: 0.25, attributionControl: true,
  });
  el._leafletMap = map; map.attributionControl.setPrefix(false);
  L.tileLayer(
    `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/${dark?"World_Dark_Gray_Base":"World_Light_Gray_Base"}/MapServer/tile/{z}/{y}/{x}`,
    {attribution: "© OpenStreetMap contributors © Esri", maxZoom: 18}).addTo(map);
  if (dark) { // 元共有版のダークティール色調
    map.createPane("teal"); map.getPane("teal").style.zIndex = 250;
    map.getPane("teal").style.pointerEvents = "none";
    L.rectangle([[-85,-180],[85,180]],
      {pane:"teal", stroke:false, fillColor:"#0e4a4e", fillOpacity:0.52, interactive:false}).addTo(map);
  }
  const latlngs = f => f.coords.map(([lon,lat]) => [lat,lon]);
  const lines = []; // {layer, kind, status}
  const addLine = (f, opts) => {
    const layer = L.polyline(latlngs(f), {lineCap:"round", lineJoin:"round", ...opts}).addTo(map);
    layer.bindTooltip(`${esc(f.label ?? (f.kind==="lift"?"リフト":"コース"))}：${stateWord(f)}`);
    lines.push({layer, f, role: opts._role});
    return layer;
  };
  const openPistes = model.feats.filter(f=>f.kind!=="lift"&&f.status==="open");
  const otherPistes = model.feats.filter(f=>f.kind!=="lift"&&f.status!=="open");
  const openLifts = model.feats.filter(f=>f.kind==="lift"&&f.status==="open");
  const otherLifts = model.feats.filter(f=>f.kind==="lift"&&f.status!=="open");
  for (const f of openPistes) addLine(f, {_role:"halo", color: dark?"#06263f":"#ffffff", opacity:0.9, weight:12});
  for (const f of otherPistes) addLine(f, {_role:"piste", color:STATUS_COLOR[f.status], opacity:0.55, weight:3});
  for (const f of openPistes) addLine(f, {_role:"open", color:STATUS_COLOR.open, opacity:1, weight:7});
  for (const f of otherLifts) addLine(f, {_role:"liftOther", color:LIFT_OTHER, opacity:0.6, weight:2, dashArray:"4 3"});
  for (const f of openLifts) addLine(f, {_role:"liftOpen", color:LIFT_OPEN, opacity:1, weight:4.5, dashArray:"9 5.4"});

  const applyWeights = () => {
    const z = map.getZoom();
    for (const {layer, role} of lines) {
      if (role==="halo") layer.setStyle({weight: lerpW(z,8,12,16)});
      else if (role==="piste") layer.setStyle({weight: lerpW(z,1.8,3,5)});
      else if (role==="open") layer.setStyle({weight: lerpW(z,4.5,7,10)});
      else if (role==="liftOther") { const w=lerpW(z,1.2,2,3); layer.setStyle({weight:w, dashArray:`${2*w} ${1.5*w}`}); }
      else if (role==="liftOpen") { const w=lerpW(z,3,4.5,6); layer.setStyle({weight:w, dashArray:`${2*w} ${1.2*w}`}); }
    }
  };

  // ラベル（線に沿って配置・open優先・衝突時は間引き。移動/ズーム後に再配置）
  map.createPane("labels"); map.getPane("labels").style.zIndex = 650;
  map.getPane("labels").style.pointerEvents = "none";
  const labelLayer = L.layerGroup().addTo(map);
  const prio = f => f.status==="open" ? (f.kind==="lift"?1:0) : 2;
  const labeled = model.feats.filter(f=>f.label).sort((a,b)=>prio(a)-prio(b));
  const pointAt = (f, t) => {
    const pts = f.coords.map(([lon,lat]) => map.latLngToContainerPoint([lat,lon]));
    const seg = []; let total = 0;
    for (let i=1;i<pts.length;i++){ const len=pts[i].distanceTo(pts[i-1]); seg.push(len); total+=len; }
    let d = total*t;
    for (let i=1;i<pts.length;i++){
      if (d<=seg[i-1] || i===pts.length-1){
        const u = seg[i-1] ? Math.min(1,d/seg[i-1]) : 0;
        const x=pts[i-1].x+(pts[i].x-pts[i-1].x)*u, y=pts[i-1].y+(pts[i].y-pts[i-1].y)*u;
        return {x, y, ang:Math.atan2(pts[i].y-pts[i-1].y, pts[i].x-pts[i-1].x)*180/Math.PI};
      }
      d-=seg[i-1];
    }
  };
  const drawLabels = () => {
    labelLayer.clearLayers();
    const size = map.getSize(), placed = [], seen = new Set();
    for (const f of labeled) {
      if (seen.has(f.label)) continue;
      seen.add(f.label);
      const fs = f.status==="open"?13:10, w = f.label.length*fs;
      for (const t of [0.5,0.35,0.65,0.2,0.8,0.42,0.58]) {
        const pt = pointAt(f, t); if (!pt) break;
        let ang = pt.ang; if (ang>90) ang-=180; if (ang<-90) ang+=180;
        const {x,y} = pt;
        if (x<w/4||x>size.x-w/4||y<8||y>size.y-8) continue;
        const rad = Math.abs(ang)*Math.PI/180;
        const bw = w*Math.cos(rad)+fs*Math.sin(rad), bh = w*Math.sin(rad)+fs*Math.cos(rad);
        if (placed.some(q=>Math.abs(q.x-x)<(q.bw+bw)/2+2 && Math.abs(q.y-y)<(q.bh+bh)/2+1)) continue;
        placed.push({x,y,bw,bh});
        const cls = f.status==="open" ? (f.kind==="lift"?"lbl lift":"lbl open") : "lbl";
        const icon = L.divIcon({className:"map-label-wrap", iconSize:[0,0],
          html:`<span class="${cls}" style="font-size:${fs}px;transform:translate(-50%,-50%) rotate(${ang.toFixed(1)}deg)">${esc(f.label)}</span>`});
        L.marker(map.containerPointToLatLng([x,y]),
          {icon, pane:"labels", interactive:false, keyboard:false}).addTo(labelLayer);
        break;
      }
    }
  };

  const b = pistes.bounds;
  map.fitBounds([[b[0][1],b[0][0]],[b[1][1],b[1][0]]], {padding:[12,12]});
  map.on("zoomend", applyWeights);
  map.on("moveend zoomend resize", drawLabels);
  applyWeights(); drawLabels();
  requestAnimationFrame(() => { map.invalidateSize(); applyWeights(); drawLabels(); });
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
  const items = uniqueNamed(model.feats, type);
  if (!items.length) return "";
  return `<h3 class="chip-head">${heading}</h3><ul class="chips">${items.map(([label,st])=>{
    const dot = st==="open" && type==="lift" ? LIFT_OPEN : STATUS_COLOR[st];
    const word = st==="unknown"?"状況未確認":type==="lift"?(st==="open"?"稼働中":"運休"):(st==="open"?"滑走可":"滑走不可");
    return `<li class="chip ${st}${type==="lift"?" lift":""}"><i style="background:${dot}"></i>${esc(label)}<span class="sr-only">（${word}）</span></li>`;
  }).join("")}</ul>`;
}

async function fetchJson(url) {
  // GitHub Pagesは max-age=600 のキャッシュを返すため、旧い空の
  // pistes.json 等が残ると地図が出なくなる。常に最新を取りに行く。
  const r = await fetch(url, {cache: "no-store"});
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}
async function main() {
  const [data, pistes] = await Promise.all([
    fetchJson("data.json"),
    fetchJson("pistes.json").catch(() => fetchJson("pistes.json")).catch(() => ({})),
  ]);
  const upd = new Date(data.updatedAt);
  const wd = WD[new Date(upd.toLocaleString("en-US",{timeZone:"Asia/Tokyo"})).getDay()];
  document.getElementById("title").textContent =
    `${fmtDate(data.updatedAt).split(" ")[0]}（${wd}）の雪情報`;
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
      <div class="forecast" aria-hidden="true">${fc.map(f => {
        const d = new Date(f.date + "T00:00:00");
        const isToday = d.toDateString() === todayStr;
        const cls = ["day", (d.getDay() === 0 || d.getDay() === 6) ? "weekend" : "",
                     isToday ? "today" : ""].join(" ");
        const cm = f.snowfallCm || 0;
        return `<div class="${cls}"><div class="cm">${cm ? cm : "·"}</div>
          <div class="bar${cm ? "" : " zero"}" style="height:${cm ? Math.max(3, cm / barMax * 56) : 3}px"></div>
          <div class="date">${isToday ? "今日" : `${d.getMonth()+1}/${d.getDate()}`}<br>(${WD[d.getDay()]})</div></div>`;
      }).join("")}</div>
      <p class="sr-only">7日間降雪予報: ${fc.map(f => { const d=new Date(f.date+"T00:00:00");
        return `${d.getMonth()+1}月${d.getDate()}日 ${f.snowfallCm||0}cm`; }).join("、")}</p>
      ${c?.summary ? `<p class="official">${esc(c.summary)}（${esc(c.updatedAt)}確認）</p>` : ""}
      ${r.stale ? `<p class="note"><span class="pill stale">取得失敗・前回データ（${rep.fetchedAt ? fmtDate(rep.fetchedAt) : "時点不明"}）</span></p>` : ""}
      ${r.forecastSource === "open-meteo" ? `<p class="note">降雪予報: 複数モデル中央値（tenki.jpにスキー場ページなし）</p>` : ""}
      <button class="toggle" aria-expanded="false" aria-label="${esc(r.name)}の詳細を開く" data-name="${esc(r.name)}" data-id="${esc(r.id)}">コース地図・詳細 ▼</button>
      <div class="detail" hidden>
        ${bannerHtml(model)}
        ${mapHtml(r, pistes[r.id], model)}
        ${!(pistes[r.id]?.features ?? []).some(x=>x.kind!=="lift"&&x.label) ? `<p class="noname">このスキー場は地図データにコース名が登録されていないため、コース名の個別表示はできません。</p>` : ""}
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
      if (open) initMap(btn.dataset.id);
    });
  });
  // 栂池高原のみ初期展開（元共有版と同じ）
  const first = document.querySelector(".toggle");
  if (first && resorts[0]?.id === "tsugaike") first.click();
}
main().catch(e => {
  document.getElementById("updated").textContent = "データの読み込みに失敗しました: " + e.message;
});
