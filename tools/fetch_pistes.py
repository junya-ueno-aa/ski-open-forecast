#!/usr/bin/env python3
"""OpenStreetMap (Overpass API) からコース/リフト形状を取得して pistes.json を作る。

静的データなので一度実行すればよい（コース新設時に再実行）。
Overpass はIP単位で遮断されることがある。その場合は自宅回線や
GitHub Actions 上（workflow_dispatch の手動実行）で実行する。
"""
import json
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
RADIUS_M = 6000


def query(lat, lon):
    q = (f"[out:json][timeout:60];"
         f"(way[\"piste:type\"](around:{RADIUS_M},{lat},{lon});"
         f"way[\"aerialway\"](around:{RADIUS_M},{lat},{lon}););out geom;")
    last = None
    for ep in ENDPOINTS:
        try:
            req = urllib.request.Request(
                ep, data=urllib.parse.urlencode({"data": q}).encode(),
                headers={"User-Agent": "ski-open-forecast/1.0"})
            with urllib.request.urlopen(req, timeout=90) as r:
                return json.loads(r.read())["elements"]
        except Exception as e:
            last = e
    raise last


def simplify(points, step=2):
    pts = [[round(p["lon"], 5), round(p["lat"], 5)] for p in points]
    if len(pts) > 60:
        pts = pts[::step] + [pts[-1]]
    return pts


def main():
    resorts = json.loads((ROOT / "resorts.json").read_text(encoding="utf-8"))
    out = {}
    for resort in resorts:
        try:
            elements = query(resort["lat"], resort["lon"])
        except Exception as e:
            print(f"{resort['name']}: FAILED {e}")
            continue
        items = []
        for el in elements:
            tags = el.get("tags", {})
            if "geometry" not in el:
                continue
            items.append({
                "type": "lift" if "aerialway" in tags else "piste",
                "name": tags.get("name"),
                "points": simplify(el["geometry"]),
            })
        out[resort["id"]] = items
        print(f"{resort['name']}: {len(items)} shapes")
    (ROOT / "pistes.json").write_text(
        json.dumps(out, ensure_ascii=False), encoding="utf-8")
    print("wrote pistes.json")


if __name__ == "__main__":
    main()
