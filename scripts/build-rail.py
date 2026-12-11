"""Build selected Japanese rail paths from OSM full relation JSON snapshots."""
import heapq
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

SOURCE = Path(sys.argv[1])


def segment(rel, start, end):
    elements = json.loads((SOURCE / f'japan-{rel}.json').read_text())['elements']
    nodes = {e['id']: (e['lat'], e['lon']) for e in elements if e['type'] == 'node'}
    ways = {e['id']: e for e in elements if e['type'] == 'way'}
    relation = next(e for e in elements if e['type'] == 'relation' and e['id'] == rel)
    graph = defaultdict(dict)
    for member in relation['members']:
        way = ways.get(member['ref']) if member['type'] == 'way' else None
        if not way or member['role'].startswith('platform') or way.get('tags', {}).get('railway') not in {'rail', 'subway', 'light_rail', 'tram'}:
            continue
        for a, b in zip(way['nodes'], way['nodes'][1:]):
            graph[a][b] = graph[b][a] = math.dist(nodes[a], nodes[b])

    def snap(stop):
        if stop in graph:
            return stop
        closest = min(graph, key=lambda n: math.dist(nodes[stop], nodes[n]))
        if math.dist(nodes[stop], nodes[closest]) > .001:
            raise ValueError(f'Stop {stop} is off the mapped route')
        return closest

    start, end = snap(start), snap(end)
    queue, distances, parents = [(0, start)], {start: 0}, {}
    while queue:
        distance, node = heapq.heappop(queue)
        if node == end:
            path = [node]
            while path[-1] != start:
                path.append(parents[path[-1]])
            return {'rel': rel, 'path': [[round(a, 6), round(b, 6)] for a, b in (nodes[n] for n in reversed(path))]}
        if distance > distances[node]:
            continue
        for other, weight in graph[node].items():
            candidate = distance + weight
            if candidate < distances.get(other, math.inf):
                distances[other], parents[other] = candidate, node
                heapq.heappush(queue, (candidate, other))
    raise ValueError(f'No connected geometry for {rel}: {start} → {end}')


mid_up, mid_down = 8028808, 2411153
specs = {
    91: [(1868626, 3978841589, 7311994774), (1868625, 7311994773, 2440148109), (1864758, 6821295872, 6821344399)],
    94: [(mid_up, 534132524, 534133830)],
    99: [(mid_down, 7811945079, 7811945096)],
    104: [(mid_up, 534132524, 5730565139), (444881, 7944112740, 7944112730)],
    110: [(1864758, 6820905981, 6821344398)],
    118: [(mid_up, 534132524, 534133830), (18665645, 8151373322, 7836257262)],
    124: [(20104825, 7836257263, 13799717463), (1839695, 3340028682, 1943230157)],
    126: [(17580262, 4049766961, 1552719999), (1872143, 6944607678, 6944607675)],
    131: [(1872143, 6944607675, 1674311145), (mid_down, 7811945042, 7811945096)],
    147: [(9802401, 3662230969, 3589537639)],
    148: [(1972960, 3589537653, 3708279850), (443272, 8300320717, 8300320724)],
    156: [(443272, 8300320724, 7883332066), (443279, 1947633322, 6189867181)],
    158: [(443279, 6189867181, 266083652), (9288982, 6219636708, 6254452461)],
    161: [(443272, 6219752293, 8300320717), (443281, 1926189615, 1926189622)],
    174: [(443272, 8300320724, 2593233094), (8015932, 2593233097, 8026646413)],
    176: [(1972960, 3558156202, 4947881828)],
    180: [(443281, 6226170642, 6219196068)],
    182: [(1972920, 1593485539, 3558156201)],
    185: [(8015932, 6184943238, 2593233097), (443272, 2593233094, 8300320724)],
    189: [(443272, 8300320724, 7883153031), (443269, 1926376078, 6274211198)],
    191: [(443269, 6274211198, 1926376086)],
    194: [(443272, 2593233094, 7883332084)],
}
data = {row: [segment(*part) for part in parts] for row, parts in specs.items()}
Path(__file__).resolve().parents[1].joinpath('japan-rail.js').write_text(
    '// Track geometry from OpenStreetMap contributors (ODbL); not timetable data.\n'
    'window.japanRail = ' + json.dumps(data, separators=(',', ':')) + ';\n', encoding='utf-8')
