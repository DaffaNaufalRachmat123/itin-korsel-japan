"""Build offline 31 March (Osaka <-> Kiyomizudera <-> Osaka Castle <-> Sakuranomiya <-> Shinsekai) paths.

Uses OpenStreetMap rail relation snapshots and OpenStreetMap foot routing (no Google Maps API).
This produces geometry only, never a 2027 timetable.
"""
import heapq
import json
import math
from pathlib import Path
import sys
import urllib.request

CACHE = Path(sys.argv[1])
OUTPUT = Path(sys.argv[2])
OSM = 'https://www.openstreetmap.org/copyright'


def dist_m(a, b):
    return math.hypot((a[0] - b[0]) * 111000, (a[1] - b[1]) * 111000 * math.cos(math.radians((a[0] + b[0]) / 2)))


def load_rel(rel_id):
    path = CACHE / f'rel-{rel_id}.json'
    if not path.exists():
        url = f'https://api.openstreetmap.org/api/0.6/relation/{rel_id}/full.json'
        req = urllib.request.Request(url, headers={'User-Agent': 'itin-korsel-japan-builder/1.0'})
        with urllib.request.urlopen(req, timeout=30) as r:
            path.write_bytes(r.read())
    return json.loads(path.read_text())


def rail_segment(rel_id, start_coord, end_coord, max_snap=250):
    els = load_rel(rel_id)['elements']
    nodes = {e['id']: (e['lat'], e['lon']) for e in els if e['type'] == 'node'}
    ways = {e['id']: e for e in els if e['type'] == 'way'}
    rel = next(e for e in els if e['type'] == 'relation' and e['id'] == rel_id)

    graph = {}
    for m in rel['members']:
        if m['type'] != 'way' or m.get('role', '').startswith('platform'):
            continue
        w = ways.get(m['ref'])
        if not w:
            continue
        rw = w.get('tags', {}).get('railway')
        if rw not in {'rail', 'subway', 'light_rail', 'tram', 'monorail'}:
            continue
        nds = [n for n in w['nodes'] if n in nodes]
        for a, b in zip(nds, nds[1:]):
            d = dist_m(nodes[a], nodes[b])
            graph.setdefault(a, {})[b] = d
            graph.setdefault(b, {})[a] = d

    # Connect tiny track-switch gaps (<40m) between parallel tracks inside stations if needed.
    # First try direct Dijkstra on the connected component closest to both endpoints.
    def find_path():
        s_node = min(graph, key=lambda n: dist_m(nodes[n], start_coord))
        e_node = min(graph, key=lambda n: dist_m(nodes[n], end_coord))
        sd, ed = dist_m(nodes[s_node], start_coord), dist_m(nodes[e_node], end_coord)
        assert sd < max_snap and ed < max_snap, f'rel {rel_id} snap too far: start={sd:.1f}m end={ed:.1f}m'
        # Find the closest start/end pair that are in the same connected component (handles double-track).
        s_cands = sorted((n for n in graph if dist_m(nodes[n], start_coord) < max_snap), key=lambda n: dist_m(nodes[n], start_coord))
        e_cands = sorted((n for n in graph if dist_m(nodes[n], end_coord) < max_snap), key=lambda n: dist_m(nodes[n], end_coord))
        # Pick the tightest connected pair
        best_pair = None
        for sc in s_cands[:12]:
            seen = {sc}
            stack = [sc]
            while stack:
                u = stack.pop()
                for v in graph[u]:
                    if v not in seen:
                        seen.add(v); stack.append(v)
            hit = next((ec for ec in e_cands if ec in seen), None)
            if hit is not None:
                best_pair = (sc, hit)
                break
        assert best_pair, f'Disconnected rail graph for rel {rel_id}'
        start_n, end_n = best_pair
        queue = [(0.0, start_n)]
        best = {start_n: 0.0}
        parent = {}
        while queue:
            cost, a = heapq.heappop(queue)
            if a == end_n:
                out = [a]
                while out[-1] in parent:
                    out.append(parent[out[-1]])
                return [[round(nodes[n][0], 5), round(nodes[n][1], 5)] for n in reversed(out)]
            if cost != best[a]:
                continue
            for b, w in graph[a].items():
                nc = cost + w
                if nc < best.get(b, math.inf):
                    best[b] = nc
                    parent[b] = a
                    heapq.heappush(queue, (nc, b))
        raise ValueError(f'Disconnected rail graph for rel {rel_id}')

    pts = find_path()
    print(f'  rail rel {rel_id}: {len(pts)} pts, start_err={dist_m(pts[0], start_coord):.0f}m, end_err={dist_m(pts[-1], end_coord):.0f}m')
    return pts


def walk_segment(a, b):
    if dist_m(a, b) < 25:
        return None
    pts_str = f'{a[1]:.6f},{a[0]:.6f};{b[1]:.6f},{b[0]:.6f}'
    url = f'https://routing.openstreetmap.de/routed-foot/route/v1/driving/{pts_str}?overview=full&geometries=geojson'
    req = urllib.request.Request(url, headers={'User-Agent': 'itin-korsel-japan-builder/1.0'})
    with urllib.request.urlopen(req, timeout=30) as r:
        data = json.load(r)
    assert data['code'] == 'Ok', f'OSRM foot failed: {data}'
    coords = [[round(p[1], 5), round(p[0], 5)] for p in data['routes'][0]['geometry']['coordinates']]
    # Ensure endpoints anchor cleanly to exact pin/station coords if within 120m
    if dist_m(coords[0], a) > 1:
        coords.insert(0, [round(a[0], 5), round(a[1], 5)])
    if dist_m(coords[-1], b) > 1:
        coords.append([round(b[0], 5), round(b[1], 5)])
    print(f'  walk {len(coords)} pts ({data["routes"][0]["distance"]:.0f}m)')
    return coords


def mk_walk(path):
    return {'kind': 'WALKING', 'path': path, 'source': OSM}


def mk_rail(kind, rel_id, line, path):
    return {'kind': kind, 'path': path, 'line': line, 'source': f'https://www.openstreetmap.org/relation/{rel_id}'}


# Exact anchor coordinates
hotel = [34.6486, 135.5050]          # Hotel Chuo Bridge
kiyomizu = [34.99486, 135.78505]     # Kiyomizu-dera Temple
lunch = [34.6852, 135.5292]          # Lunch area · Osaka Castle Park
nishinomaru = [34.6865, 135.5230]    # Nishinomaru Garden
castle = [34.6863, 135.5297]         # Osaka Castle Park
sakuranomiya = [34.7070, 135.5188]   # Kema Sakuranomiya Park
shinsekai = [34.6525, 135.5063]      # Shinsekai · Tsutenkaku
expocity = [34.8057, 135.5349]       # LaLaport EXPOCITY / 109 Cinemas Osaka EXPOCITY

# Stations
st_dobutsuen = [34.648765, 135.504537]
st_yodo_m = [34.691636, 135.500926]
st_yodo_k = [34.69242, 135.50155]
st_kiyomizu_gojo = [34.995622, 135.768397]
st_temmabashi_k = [34.69035, 135.51695]
st_temmabashi_t = [34.689721, 135.517304]
st_tanimachi4 = [34.682357, 135.517343]
st_osakajokoen = [34.687759, 135.534377]
st_sakuranomiya = [34.704824, 135.520298]
st_shinimamiya = [34.649949, 135.502221]
st_miyakojima = [34.708948, 135.525861]
st_dainichi_t = [34.749845, 135.5788]
st_dainichi_m = [34.748839, 135.578862]
st_bampaku = [34.806705, 135.530148]
st_tennoji_t = [34.649426, 135.513566]
st_tennoji_m = [34.64675, 135.51345]

print('Building rail segments...')
midosuji_yodo = rail_segment(8028808, st_dobutsuen, st_yodo_m)
keihan_out = rail_segment(1921059, st_yodo_k, st_kiyomizu_gojo)
keihan_back = rail_segment(1921059, st_kiyomizu_gojo, st_temmabashi_k)
tanimachi_t4 = rail_segment(444907, st_temmabashi_t, st_tanimachi4)
jr_castle_sakura = rail_segment(1864758, st_osakajokoen, st_sakuranomiya)
jr_sakura_shinimamiya = rail_segment(1864758, st_sakuranomiya, st_shinimamiya)
tanimachi_dainichi = rail_segment(444907, st_miyakojima, st_dainichi_t)
monorail_expocity = rail_segment(6011645, st_dainichi_m, st_bampaku)
monorail_back = monorail_expocity[::-1]
tanimachi_tennoji = rail_segment(444907, st_dainichi_t, st_tennoji_t)
midosuji_tennoji = rail_segment(8028808, st_tennoji_m, st_dobutsuen, max_snap=350)

def opt_walk(a, b):
    p = walk_segment(a, b)
    return mk_walk(p) if p else None


print('Building walk segments...')
leg_hotel_kiyomizu = [
    p for p in [
        opt_walk(hotel, midosuji_yodo[0]),
        mk_rail('SUBWAY', 8028808, 'Osaka Metro Midosuji Line', midosuji_yodo),
        opt_walk(midosuji_yodo[-1], keihan_out[0]),
        mk_rail('TRAIN', 1921059, 'Keihan Main Line', keihan_out),
        mk_walk(walk_segment(keihan_out[-1], kiyomizu)),
    ] if p
]

leg_kiyomizu_lunch = [
    p for p in [
        mk_walk(walk_segment(kiyomizu, keihan_back[0])),
        mk_rail('TRAIN', 1921059, 'Keihan Main Line', keihan_back),
        opt_walk(keihan_back[-1], tanimachi_t4[0]),
        mk_rail('SUBWAY', 444907, 'Osaka Metro Tanimachi Line', tanimachi_t4),
        mk_walk(walk_segment(tanimachi_t4[-1], lunch)),
    ] if p
]

leg_lunch_nishinomaru = [mk_walk(walk_segment(lunch, nishinomaru))]
leg_nishinomaru_castle = [mk_walk(walk_segment(nishinomaru, castle))]

leg_castle_sakura = [
    mk_walk(walk_segment(castle, jr_castle_sakura[0])),
    mk_rail('TRAIN', 1864758, 'JR Osaka Loop Line', jr_castle_sakura),
    mk_walk(walk_segment(jr_castle_sakura[-1], sakuranomiya)),
]

leg_sakura_shinsekai = [
    mk_walk(walk_segment(sakuranomiya, jr_sakura_shinimamiya[0])),
    mk_rail('TRAIN', 1864758, 'JR Osaka Loop Line', jr_sakura_shinimamiya),
    mk_walk(walk_segment(jr_sakura_shinimamiya[-1], shinsekai)),
]

leg_shinsekai_hotel = [mk_walk(walk_segment(shinsekai, hotel))]

leg_sakura_expocity = [
    p for p in [
        opt_walk(sakuranomiya, tanimachi_dainichi[0]),
        mk_rail('SUBWAY', 444907, 'Osaka Metro Tanimachi Line', tanimachi_dainichi),
        opt_walk(tanimachi_dainichi[-1], monorail_expocity[0]),
        mk_rail('TRAIN', 6011645, 'Osaka Monorail Main Line', monorail_expocity),
        opt_walk(monorail_expocity[-1], expocity),
    ] if p
]

leg_expocity_hotel = [
    p for p in [
        opt_walk(expocity, monorail_back[0]),
        mk_rail('TRAIN', 6011645, 'Osaka Monorail Main Line', monorail_back),
        opt_walk(monorail_back[-1], tanimachi_tennoji[0]),
        mk_rail('SUBWAY', 444907, 'Osaka Metro Tanimachi Line', tanimachi_tennoji),
        opt_walk(tanimachi_tennoji[-1], midosuji_tennoji[0]),
        mk_rail('SUBWAY', 8028808, 'Osaka Metro Midosuji Line', midosuji_tennoji),
        opt_walk(midosuji_tennoji[-1], hotel),
    ] if p
]

result = {
    'places': {
        'hotel': ['Hotel Chuo Bridge', *hotel],
        'kiyomizu': ['Kiyomizu-dera Temple', *kiyomizu],
        'lunch': ['Lunch area · Osaka Castle Park', *lunch, True],
        'nishinomaru': ['Nishinomaru Garden', *nishinomaru],
        'castle': ['Osaka Castle Park', *castle],
        'sakuranomiya': ['Kema Sakuranomiya Park', *sakuranomiya, True],
        'shinsekai': ['Shinsekai · Tsutenkaku', *shinsekai],
        'expocity': ['LaLaport EXPOCITY · 109 Cinemas', *expocity],
    },
    'legs': {
        'hotel:kiyomizu': leg_hotel_kiyomizu,
        'kiyomizu:lunch': leg_kiyomizu_lunch,
        'lunch:nishinomaru': leg_lunch_nishinomaru,
        'nishinomaru:castle': leg_nishinomaru_castle,
        'castle:sakuranomiya': leg_castle_sakura,
        'sakuranomiya:shinsekai': leg_sakura_shinsekai,
        'shinsekai:hotel': leg_shinsekai_hotel,
        'sakuranomiya:expocity': leg_sakura_expocity,
        'expocity:hotel': leg_expocity_hotel,
    }
}

# Verify continuity of every single leg!
for name, parts in result['legs'].items():
    for a, b in zip(parts, parts[1:]):
        g = dist_m(a['path'][-1], b['path'][0])
        assert g < 80, f'Gap too large in {name}: {g:.1f}m'
    print(f'Verified leg {name}: {len(parts)} parts, total pts={sum(len(p["path"]) for p in parts)}')

OUTPUT.write_text(
    '// Track and foot geometry from OpenStreetMap contributors (ODbL); not timetable data.\n'
    '// Rebuild with scripts/build-march31-routes.py.\n'
    'window.march31Routes = ' + json.dumps(result, ensure_ascii=False, separators=(',', ':')) + ';\n',
    encoding='utf-8'
)
print(f'Wrote {OUTPUT} ({OUTPUT.stat().st_size} bytes)')
