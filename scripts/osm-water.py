#!/usr/bin/env python3
"""Build water polygons (lon/lat) for one metro from raw Overpass JSON.

  python3 scripts/osm-water.py <coast.json> <water.json> <west,south,east,north> <out.json> [min_km2] [parks.json]

coast.json  Overpass: way["natural"="coastline"](bbox); out geom;
water.json  Overpass: natural=water and waterway=riverbank ways and relations (bbox); out geom;

Sea faces come from the coastline (OSM puts water on the RIGHT of a coastline way), so the
Hudson, East River, Harlem River and both bays come out as real width polygons. Inland water
(reservoirs, rivers mapped as areas) is added when it is big enough to matter at map scale.
Optional parks.json (named leisure=park ways and relations, out geom) adds big parks
as green polygons, with the water cut out of them.
bake-routes.mjs projects the result into the same Web Mercator frame as the roads.
"""
import json, math, sys
from shapely.geometry import LineString, Polygon, Point, box as sbox, MultiPolygon
from shapely.ops import unary_union, polygonize
from shapely.strtree import STRtree

coast_p, water_p, bbox_s, out_p = sys.argv[1:5]
MIN_KM2 = float(sys.argv[5]) if len(sys.argv) > 5 else 0.2
west, south, east, north = [float(v) for v in bbox_s.split(",")]
BOX = sbox(west, south, east, north)
KX = math.cos(math.radians((south + north) / 2))
KM2 = 111.2 * 111.2 * KX  # km^2 per deg^2

def line_of(geom):
    return [(p["lon"], p["lat"]) for p in geom]

# ---- sea from the coastline
lines = []
for el in json.load(open(coast_p))["elements"]:
    if el["type"] != "way" or len(el.get("geometry", [])) < 2:
        continue
    ls = LineString(line_of(el["geometry"]))
    cut = ls.intersection(BOX)
    parts = [cut] if cut.geom_type == "LineString" else list(getattr(cut, "geoms", []))
    for part in parts:
        if part.geom_type == "LineString" and part.length > 0:
            lines.append(part)
# direction matters: intersection can reverse nothing for a simple way, but verify cheaply
net = unary_union(lines + [BOX.exterior])
faces = list(polygonize(net))
tree = STRtree(faces)
eps = 4e-6
right_votes = {}
left_votes = {}
def vote(table, x, y):
    pt = Point(x, y)
    for idx in tree.query(pt):
        if faces[idx].contains(pt):
            table[int(idx)] = table.get(int(idx), 0) + 1
for ln in lines:
    c = list(ln.coords)
    # probe either side of travel; a mis-oriented pier or island way must not outvote the shore
    step = max(1, len(c) // 40)
    for i in range(0, len(c) - 1, step):
        (x0, y0), (x1, y1) = c[i], c[i + 1]
        dx, dy = x1 - x0, y1 - y0
        n = math.hypot(dx, dy)
        if n == 0:
            continue
        mx, my = (x0 + x1) / 2, (y0 + y1) / 2
        nx, ny = dy / n * eps, -dx / n * eps  # right-hand normal
        vote(right_votes, mx + nx, my + ny)
        vote(left_votes, mx - nx, my - ny)
sea_ids = {i for i, r in right_votes.items() if r > left_votes.get(i, 0)}
sea = [faces[i] for i in sea_ids]

# ---- inland water polygons
def ring(g):
    pts = line_of(g)
    return pts

inland = []
def add_poly(p):
    if p.is_empty:
        return
    if not p.is_valid:
        p = p.buffer(0)
    if p.area * KM2 >= MIN_KM2:
        inland.append(p)

for el in json.load(open(water_p))["elements"]:
    t = el.get("tags", {})
    if el["type"] == "way":
        g = el.get("geometry", [])
        if len(g) > 3 and g[0] == g[-1]:
            add_poly(Polygon(ring(g)))
    elif el["type"] == "relation":
        outer = [LineString(ring(m["geometry"])) for m in el.get("members", []) if m.get("role") == "outer" and len(m.get("geometry", [])) > 1]
        inner = [LineString(ring(m["geometry"])) for m in el.get("members", []) if m.get("role") == "inner" and len(m.get("geometry", [])) > 1]
        if not outer:
            continue
        o = unary_union(list(polygonize(unary_union(outer))))
        if inner:
            i = unary_union(list(polygonize(unary_union(inner))))
            o = o.difference(i)
        parts = [o] if o.geom_type == "Polygon" else list(getattr(o, "geoms", []))
        for part in parts:
            add_poly(part)

water = unary_union(sea + [p.intersection(BOX) for p in inland])
water = water.simplify(0.00035, preserve_topology=True)  # about 30 m
polys = [water] if water.geom_type == "Polygon" else [g for g in water.geoms if g.geom_type == "Polygon"]
out = []
for p in polys:
    if p.area * KM2 < 0.05:
        continue
    out.append([[list(map(lambda v: round(v, 5), c)) for c in p.exterior.coords]] +
               [[list(map(lambda v: round(v, 5), c)) for c in r.coords] for r in p.interiors if Polygon(r).area * KM2 >= 0.05])
parks_out = []
if len(sys.argv) > 6:
    for el in json.load(open(sys.argv[6]))["elements"]:
        if el["type"] == "way":
            g = el.get("geometry", [])
            shapes = [Polygon(line_of(g))] if len(g) > 3 and g[0] == g[-1] else []
        else:
            outer = [LineString(line_of(m["geometry"])) for m in el.get("members", []) if m.get("role") == "outer" and len(m.get("geometry", [])) > 1]
            shapes = list(polygonize(unary_union(outer))) if outer else []
        for sh in shapes:
            sh = sh.buffer(0).intersection(BOX).difference(water)
            for part in ([sh] if sh.geom_type == "Polygon" else [g2 for g2 in getattr(sh, "geoms", []) if g2.geom_type == "Polygon"]):
                if part.area * KM2 >= 0.5:
                    part = part.simplify(0.0002, preserve_topology=True)
                    parks_out.append([[round(v, 5) for v in c] for c in part.exterior.coords])
json.dump({"bbox": [west, south, east, north], "polys": out, "parks": parks_out}, open(out_p, "w"), separators=(",", ":"))
print(out_p, "parks", len(parks_out), "faces", len(faces), "sea", len(sea), "inland", len(inland), "polys", len(out),
      "pts", sum(len(r) for p in out for r in p))
