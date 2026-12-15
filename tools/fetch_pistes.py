#!/usr/bin/env python3
"""OpenStreetMap公式APIからコース/リフト形状を取得して pistes.json を作る。

静的データなので一度実行すればよい（コース新設時に再実行）。
Overpass APIはIP単位で遮断されることがあるため、OSM公式APIの
mapエンドポイント（bbox指定）を使う。

取得に失敗した場は既存pistes.jsonのデータを保持する。
全場失敗した場合は既存ファイルを上書きせず異常終了する。
"""
import json
import math
import sys
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# resorts.jsonの座標は予報用の概略値のため、地図取得用に実位置へ補正する
CENTERS = {
    "tsugaike": (36.745, 137.870),
    "shirakaba": (36.127, 138.281),
    "koumi": (36.054, 138.407),
    "sugadaira": (36.540, 138.320),
    "blanche": (36.142, 138.202),
    "ogna": (36.782, 139.167),
    "hinoemata": (37.032, 139.397),
    "daikura": (37.179, 139.630),
}
RADIUS_M = 2500


def dist_m(lat1, lon1, lat2, lon2):
    r = 6371000
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def simplify(points):
    pts = [[round(x, 5), round(y, 5)] for x, y in points]
    if len(pts) > 60:
        pts = pts[::2] + [pts[-1]]
    return pts


def fetch(lat, lon):
    dlat, dlon = 0.03, 0.038
    bbox = f"{lon - dlon},{lat - dlat},{lon + dlon},{lat + dlat}"
    url = f"https://api.openstreetmap.org/api/0.6/map?bbox={bbox}"
    req = urllib.request.Request(url, headers={"User-Agent": "ski-open-forecast/1.0"})
    with urllib.request.urlopen(req, timeout=90) as resp:
        root = ET.fromstring(resp.read())
    nodes = {n.get("id"): (float(n.get("lon")), float(n.get("lat")))
             for n in root.findall("node")}
    items = []
    for w in root.findall("way"):
        tags = {t.get("k"): t.get("v") for t in w.findall("tag")}
        if "piste:type" not in tags and "aerialway" not in tags:
            continue
        pts = [nodes[nd.get("ref")] for nd in w.findall("nd")
               if nd.get("ref") in nodes]
        if len(pts) < 2:
            continue
        if min(dist_m(lat, lon, y, x) for x, y in pts) > RADIUS_M:
            continue
        items.append({
            "type": "lift" if "aerialway" in tags else "piste",
            "name": tags.get("name"),
            "points": simplify(pts),
        })
    return items


def main():
    # pistes.jsonは元共有版に合わせたキュレーション済みデータ（name/label/center/bounds）。
    # OSM bbox再取得は隣接スキー場の混入と形状欠落を招くため、既存データを保持して終了する。
    pistes_path = ROOT / "pistes.json"
    if pistes_path.exists():
        try:
            existing = json.loads(pistes_path.read_text(encoding="utf-8"))
            if existing and all(isinstance(v, dict) and v.get("features")
                                 for v in existing.values()):
                print("curated pistes.json kept (no refetch)")
                return 0
        except Exception:
            pass
    resorts = json.loads((ROOT / "resorts.json").read_text(encoding="utf-8"))
    pistes_path = ROOT / "pistes.json"
    existing = {}
    if pistes_path.exists():
        try:
            existing = json.loads(pistes_path.read_text(encoding="utf-8"))
        except Exception:
            existing = {}
    out = {}
    failures = 0
    for resort in resorts:
        lat, lon = CENTERS.get(resort["id"], (resort["lat"], resort["lon"]))
        try:
            items = fetch(lat, lon)
            if not items:
                raise ValueError("no shapes found")
        except Exception as e:
            failures += 1
            print(f"{resort['name']}: FAILED {e}")
            if existing.get(resort["id"]):
                out[resort["id"]] = existing[resort["id"]]
                print(f"{resort['name']}: kept existing {len(out[resort['id']])} shapes")
            continue
        out[resort["id"]] = items
        print(f"{resort['name']}: {len(items)} shapes")
    if failures == len(resorts):
        print("all resorts failed; existing pistes.json kept", file=sys.stderr)
        return 1
    pistes_path.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    print("wrote pistes.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
