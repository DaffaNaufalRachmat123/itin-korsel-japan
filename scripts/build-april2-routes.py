"""Build offline 2 April evening Tokyo routes (Ace Inn Asakusa <-> Tokyo Midtown Hibiya / TOHO Cinemas Hibiya).

Uses OpenStreetMap Tokyo Metro Hibiya Line (relation 443272) and OpenStreetMap foot routing (no Google Maps API).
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
        if not w or w.get('tags', {}).get('railway') not in {'rail', 'subway', 'light_rail', 'tram'}:
            continue
        nds = [n for n in w['nodes'] if n in nodes]
        for a, b in zip(nds, nds[1:]):
            d = dist_m(nodes[a], nodes[b])
            graph.setdefault(a, {})[b] = d
            graph.setdefault(b, {})[a] = d

    s_cands = sorted((n for n in graph if dist_m(nodes[n], start_coord) < max_snap), key=lambda n: dist_m(nodes[n], start_coord))
    e_cands = sorted((n for n in graph if dist_m(nodes[n], end_coord) < max_snap), key=lambda n: dist_m(nodes[n], end_coord))
    best_pair = None
    for sc in s_cands[:12]:
        seen = {sc}
        stack = [sc]
        while stack:
            u = stack.pop()
            for v in graph[u]:
                if v not in seen:
                    seen.add(v)
                    stack.append(v)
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
            pts = [[round(nodes[n][0], 5), round(nodes[n][1], 5)] for n in reversed(out)]
            print(f'  rail rel {rel_id}: {len(pts)} pts, start_err={dist_m(pts[0], start_coord):.0f}m, end_err={dist_m(pts[-1], end_coord):.0f}m')
            return pts
        if cost != best[a]:
            continue
        for b, w in graph[a].items():
            nc = cost + w
            if nc < best.get(b, math.inf):
                best[b] = nc
                parent[b] = a
                heapq.heappush(queue, (nc, b))
    raise ValueError(f'No path in rel {rel_id}')


def walk_segment(a, b):
    pts_str = f'{a[1]:.6f},{a[0]:.6f};{b[1]:.6f},{b[0]:.6f}'
    url = f'https://routing.openstreetmap.de/routed-foot/route/v1/driving/{pts_str}?overview=full&geometries=geojson'
    req = urllib.request.Request(url, headers={'User-Agent': 'itin-korsel-japan-builder/1.0'})
    with urllib.request.urlopen(req, timeout=30) as r:
        data = json.load(r)
    assert data['code'] == 'Ok', f'OSRM foot failed: {data}'
    coords = [[round(p[1], 5), round(p[0], 5)] for p in data['routes'][0]['geometry']['coordinates']]
    if dist_m(coords[0], a) > 1:
        coords.insert(0, [round(a[0], 5), round(a[1], 5)])
    if dist_m(coords[-1], b) > 1:
        coords.append([round(b[0], 5), round(b[1], 5)])
    print(f'  walk {len(coords)} pts ({data["routes"][0]["distance"]:.0f}m)')
    return coords


mk_walk = lambda path: {'kind': 'WALKING', 'path': path, 'source': OSM}
mk_sub = lambda path: {'kind': 'SUBWAY', 'path': path, 'line': 'Tokyo Metro Hibiya Line', 'source': 'https://www.openstreetmap.org/relation/443272'}

hotel = [35.72183, 139.79502]         # Ace Inn Asakusa
hibiya = [35.67347, 139.75925]        # Tokyo Midtown Hibiya / TOHO Cinemas Hibiya
st_iriya = [35.720734, 139.78457]     # Iriya Station (H19)
st_hibiya = [35.674427, 139.760362]   # Hibiya Station (H08)

print('Building Hibiya Line rail segment...')
hibiya_out = rail_segment(443272, st_iriya, st_hibiya)
hibiya_back = hibiya_out[::-1]

print('Building walk segments...')
walk_hotel_iriya = walk_segment(hotel, hibiya_out[0])
walk_hibiya_mall = walk_segment(hibiya_out[-1], hibiya)
walk_mall_hibiya = walk_segment(hibiya, hibiya_back[0])
walk_iriya_hotel = walk_segment(hibiya_back[-1], hotel)

result = {
    'places': {
        'hotel': ['Ace Inn Asakusa', *hotel],
        'hibiya': ['Tokyo Midtown Hibiya · TOHO Cinemas', *hibiya],
    },
    'legs': {
        'hotel:hibiya': [mk_walk(walk_hotel_iriya), mk_sub(hibiya_out), mk_walk(walk_hibiya_mall)],
        'hibiya:hotel': [mk_walk(walk_mall_hibiya), mk_sub(hibiya_back), mk_walk(walk_iriya_hotel)],
    }
}

for name, parts in result['legs'].items():
    for a, b in zip(parts, parts[1:]):
        g = dist_m(a['path'][-1], b['path'][0])
        assert g < 80, f'Gap too large in {name}: {g:.1f}m'
    print(f'Verified leg {name}: {len(parts)} parts, total pts={sum(len(p["path"]) for p in parts)}')

OUTPUT.write_text(
    '// Track and foot geometry from OpenStreetMap contributors (ODbL); not timetable data.\n'
    '// Rebuild with scripts/build-april2-routes.py.\n'
    'window.april2Routes = ' + json.dumps(result, ensure_ascii=False, separators=(',', ':')) + ';\n',
    encoding='utf-8'
)
print(f'Wrote {OUTPUT} ({OUTPUT.stat().st_size} bytes)')
