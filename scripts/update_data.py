#!/usr/bin/env python3
"""8スキー場の雪情報を取得して data.json を生成する（標準ライブラリのみ）。

取得元:
  - tenki.jp スキー場ページ（積雪・滑走可否・過去24時間・7日間降雪予報・営業期間）
  - Open-Meteo（檜枝岐温泉のみ。tenki.jpにスキー場ページがないため）
  - 公式サイト（キーワードを含む行を公式発表の抜粋として保存）
滑走可コース/稼働リフトは overrides.json（手動確認分）をマージする。
取得に失敗した場は前回 data.json の値を保持し、stale=true と前回時点を残す。
"""
import html
import json
import re
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
JST = timezone(timedelta(hours=9))
UA = {"User-Agent": "Mozilla/5.0 (compatible; ski-open-forecast/1.0)"}


def fetch(url, timeout=30):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read()
    for enc in ("utf-8", "cp932", "euc_jp"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="ignore")


def html_lines(page):
    page = re.sub(r"<script.*?</script>|<style.*?</style>", "", page, flags=re.S | re.I)
    text = re.sub(r"<[^>]+>", "\n", page)
    return [html.unescape(x).strip() for x in text.splitlines() if x.strip()]


def num(s):
    if s is None:
        return None
    m = re.search(r"-?\d+(?:\.\d+)?", str(s))
    return float(m.group()) if m else None


def int_or_none(v):
    return None if v is None else int(round(v))


def parse_tenki(url, today):
    lines = html_lines(fetch(url))
    out = {"forecast": []}

    def after(label, start=0):
        for i in range(start, len(lines)):
            if lines[i] == label and i + 1 < len(lines):
                return lines[i + 1], i
        return None, -1

    # ゲレンデの積雪ブロック
    _, gi = after("ゲレンデの積雪")
    if gi >= 0:
        status, _ = after("状況", gi)
        quality, _ = after("雪質", gi)
        depth, _ = after("積雪", gi)
        past, _ = after("過去24時間", gi)
        out["status"] = status
        out["snowQuality"] = None if quality in (None, "---", "-") else quality
        out["depthCm"] = int_or_none(num(depth)) if depth and "cm" in depth else None
        out["past24Cm"] = int_or_none(num(past)) if past and "cm" in past else None

    season, _ = after("営業期間")
    out["seasonText"] = season

    # 今日・明日の天気ブロック
    def day_block(label):
        for i, l in enumerate(lines):
            if l.startswith(label):
                # 例: 今日の天気　12月15日 / (火) / 曇一時雪 / 最高 / 0 / ℃ / 最低 / -4 / ℃ / 風： / 3m/s / 降雪： / 0cm
                weather = lines[i + 2]
                high = num(lines[i + 4]) if i + 4 < len(lines) else None
                low = num(lines[i + 7]) if i + 7 < len(lines) else None
                snow = None
                for j in range(i, min(i + 16, len(lines))):
                    if lines[j].startswith("降雪"):
                        v = lines[j].replace("降雪：", "").replace("降雪:", "")
                        snow = num(v) if num(v) is not None else (
                            num(lines[j + 1]) if j + 1 < len(lines) else None)
                        break
                return weather, high, low, snow
        return None

    for offset, label in ((0, "今日の天気"), (1, "明日の天気")):
        b = day_block(label)
        if b:
            weather, high, low, snow = b
            out["forecast"].append({
                "date": (today + timedelta(days=offset)).isoformat(),
                "weather": weather, "high": int_or_none(high),
                "low": int_or_none(low), "snowfallCm": int_or_none(snow) or 0,
            })

    # 2週間天気テーブル（明後日以降）: 日付/(/曜/)/天気/最高/最低/風/降雪
    try:
        start = lines.index("2週間天気")
    except ValueError:
        start = -1
    if start >= 0:
        i = start
        while i < len(lines) - 8 and len(out["forecast"]) < 7:
            if re.fullmatch(r"\d{1,2}日", lines[i]) and lines[i + 1] == "(":
                day = int(lines[i][:-1])
                date = today + timedelta(days=2 + (len(out["forecast"]) - 2))
                # 日付のずれを補正（月またぎ含む簡易判定）
                if date.day != day:
                    for delta in range(-3, 4):
                        cand = date + timedelta(days=delta)
                        if cand.day == day:
                            date = cand
                            break
                out["forecast"].append({
                    "date": date.isoformat(), "weather": lines[i + 4],
                    "high": int_or_none(num(lines[i + 5])),
                    "low": int_or_none(num(lines[i + 6])),
                    "snowfallCm": int_or_none(num(lines[i + 8])) or 0,
                })
                i += 9
            else:
                i += 1
    if not out["forecast"]:
        raise ValueError("tenki forecast not found")
    return out


WEATHER_CODES = {
    0: "晴", 1: "晴時々曇", 2: "曇時々晴", 3: "曇", 45: "霧", 48: "霧",
    51: "霧雨", 53: "霧雨", 55: "霧雨", 56: "霧雨", 57: "霧雨",
    61: "雨", 63: "雨", 65: "雨", 66: "雨", 67: "雨",
    71: "雪", 73: "雪", 75: "雪", 77: "雪",
    80: "雨", 81: "雨", 82: "雨", 85: "雪", 86: "雪",
    95: "雷雨", 96: "雷雨", 99: "雷雨",
}


MODELS = ["ecmwf_ifs025", "gfs_seamless", "jma_seamless", "icon_seamless"]
MODEL_LABELS = {"ecmwf_ifs025": "ECMWF", "gfs_seamless": "GFS",
                "jma_seamless": "気象庁JMA", "icon_seamless": "ICON"}


def snow_ratio(tmean):
    """気温(℃)に応じた雪水比。寒いほど軽い雪で比が大きい。"""
    table = [(-15, 22), (-12, 20), (-8, 17), (-4, 14), (-1, 11),
             (0.5, 8), (1.5, 5), (2.5, 2), (3.5, 0)]
    if tmean <= table[0][0]:
        return table[0][1]
    for (t0, r0), (t1, r1) in zip(table, table[1:]):
        if tmean <= t1:
            return r0 + (r1 - r0) * (tmean - t0) / (t1 - t0)
    return 0


def median(vals):
    vals = sorted(vals)
    n = len(vals)
    return vals[n // 2] if n % 2 else (vals[n // 2 - 1] + vals[n // 2]) / 2


def parse_open_meteo_multi(resort, today):
    """複数モデルの中央値降雪予報。

    各モデルについて、格子標高からゲレンデ標高(elevM)へ気温を
    逓減率0.65℃/100mで補正し、降水量×雪水比で降雪量を再計算する。
    日別に中央値と最小〜最大（モデルのばらつき）を返す。
    """
    url = (
        "https://api.open-meteo.com/v1/forecast"
        f"?latitude={resort['lat']}&longitude={resort['lon']}"
        "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum"
        "&hourly=precipitation,temperature_2m"
        f"&models={','.join(MODELS)}"
        "&past_days=1&forecast_days=7&timezone=Asia%2FTokyo"
    )
    data = json.loads(fetch(url))
    grid_elev = data.get("elevation") or resort["elevM"]
    lapse = -0.0065 * (resort["elevM"] - grid_elev)  # ゲレンデ標高への気温補正
    daily = data["daily"]
    forecast = []
    # past_days=1 のため daily の先頭は前日。今日以降の7日だけを使う
    today_str = today.isoformat() if hasattr(today, "isoformat") else str(today)
    day_idx = [i for i, d in enumerate(daily["time"]) if d >= today_str][:7]
    for i in day_idx:
        date = daily["time"][i]
        snows, highs, lows = [], [], []
        for m in MODELS:
            def at(key):
                vals = daily.get(f"{key}_{m}") or []
                return vals[i] if i < len(vals) else None
            precip = at("precipitation_sum")
            tmax = at("temperature_2m_max")
            tmin = at("temperature_2m_min")
            if precip is None or tmax is None or tmin is None:
                continue
            tmax_c, tmin_c = tmax + lapse, tmin + lapse
            tmean = (tmax_c + tmin_c) / 2
            snows.append(precip * snow_ratio(tmean) / 10)  # mm→cm
            highs.append(tmax_c)
            lows.append(tmin_c)
        if not snows:
            continue
        codes = daily.get(f"weather_code_{MODELS[0]}") or []
        code = codes[i] if i < len(codes) else 3
        forecast.append({
            "date": date,
            "weather": WEATHER_CODES.get(code, "曇"),
            "high": int_or_none(median(highs)),
            "low": int_or_none(median(lows)),
            "snowfallCm": int_or_none(median(snows)) or 0,
            "snowfallMinCm": int_or_none(min(snows)) or 0,
            "snowfallMaxCm": int_or_none(max(snows)) or 0,
            "models": len(snows),
        })
    if not forecast:
        raise ValueError("open-meteo multi-model forecast empty")
    # 過去24時間: 現在時刻(JST)から遡る24時間分をモデルごとに合計し中央値
    # （hourly は past_days=1 + forecast_days=7 の全期間を含むため末尾は未来）
    hourly = data.get("hourly", {})
    times = hourly.get("time") or []
    now_jst = datetime.now(JST).replace(tzinfo=None)
    window = [i for i, t in enumerate(times)
              if now_jst - timedelta(hours=24)
              < datetime.fromisoformat(t) <= now_jst]
    past = []
    for m in MODELS:
        precip_h = hourly.get(f"precipitation_{m}") or []
        temp_h = hourly.get(f"temperature_2m_{m}") or []
        if window and len(precip_h) > window[-1] and len(temp_h) > window[-1]:
            total = sum((precip_h[i] or 0)
                        * snow_ratio((temp_h[i] or 0) + lapse) / 10
                        for i in window)
            past.append(total)
    return {
        "forecast": forecast,
        "past24Cm": int_or_none(median(past)) if past else None,
        "modelsUsed": [MODEL_LABELS[m] for m in MODELS],
        "elevM": resort["elevM"],
    }


def parse_open_meteo(resort, today):
    multi = parse_open_meteo_multi(resort, today)
    return {
        "status": None, "snowQuality": None, "depthCm": None,
        "past24Cm": multi["past24Cm"], "seasonText": resort.get("seasonText"),
        "forecast": multi["forecast"],
    }


OFFICIAL_KEYWORDS = ("滑走", "オープン", "リフト運行", "営業", "積雪", "クローズ", "運休")


def official_snippet(url):
    try:
        lines = html_lines(fetch(url, timeout=20))
    except Exception:
        return None
    hits = []
    for l in lines:
        if 8 <= len(l) <= 120 and any(k in l for k in OFFICIAL_KEYWORDS):
            if l not in hits:
                hits.append(l)
        if len(hits) >= 3:
            break
    return hits or None


def main():
    resorts = json.loads((ROOT / "resorts.json").read_text(encoding="utf-8"))
    overrides = json.loads((ROOT / "overrides.json").read_text(encoding="utf-8"))
    prev = {}
    prev_path = ROOT / "data.json"
    if prev_path.exists():
        try:
            prev = {r["id"]: r for r in json.loads(
                prev_path.read_text(encoding="utf-8")).get("resorts", [])}
        except Exception:
            prev = {}

    now = datetime.now(JST)
    today = now.date()
    out_resorts = []
    failures = []
    for resort in resorts:
        rid = resort["id"]
        entry = {k: resort[k] for k in
                 ("id", "name", "formalName", "area", "elevation",
                  "officialUrl", "tenkiUrl")}
        entry["forecastSource"] = resort.get("forecastSource", "tenki")
        try:
            if entry["forecastSource"] == "open-meteo":
                report = parse_open_meteo(resort, today)
            else:
                report = parse_tenki(resort["tenkiUrl"], today)
            report["fetchedAt"] = now.isoformat(timespec="seconds")
            entry["report"] = report
            entry["stale"] = False
        except Exception as e:  # 前回データを保持
            failures.append(f"{rid}: {e}")
            old = prev.get(rid, {})
            entry["report"] = old.get("report")
            entry["stale"] = True
        try:
            entry["modelForecast"] = parse_open_meteo_multi(resort, today)
        except Exception as e:
            entry["modelForecast"] = prev.get(rid, {}).get("modelForecast")
            failures.append(f"{rid} model: {e}")
        entry["officialSnippet"] = official_snippet(resort["officialUrl"])
        entry["course"] = overrides.get(rid)
        out_resorts.append(entry)
        r = entry["report"] or {}
        print(f"{resort['name']}: status={r.get('status')} depth={r.get('depthCm')} "
              f"past24={r.get('past24Cm')} forecast7d="
              f"{sum(f['snowfallCm'] for f in r.get('forecast', []))}cm "
              f"stale={entry['stale']}")

    data = {
        "updatedAt": now.isoformat(timespec="seconds"),
        "resorts": out_resorts,
    }
    prev_path.write_text(
        json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"wrote {prev_path} ({len(out_resorts)} resorts)")
    if failures:
        print("failures (kept previous data):", *failures, sep="\n  ")
    # 全場失敗なら異常終了してActionsで気付けるようにする
    if len(failures) == len(resorts):
        sys.exit(1)


if __name__ == "__main__":
    main()
