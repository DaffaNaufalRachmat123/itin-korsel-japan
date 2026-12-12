"""Build offline Fuji Excursion and Red Line paths; no Google Maps requests.

Inputs: MLIT N02-21 railway dataset ZIP and Fujikyu Bus GTFS ZIP.
The bus feed does not provide shapes: match its ordered stops to mapped roads.
This produces geometry only, never a timetable.
"""
import csv
import heapq
import io
import json
import math
from pathlib import Path
import sys
from urllib.request import urlopen
from zipfile import ZipFile

rail_zip, bus_zip, output = sys.argv[1:]
mlit = 'https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N02-v3_0.html'
fujikyu = 'https://bus.fujikyu.co.jp/rosen/gtfs'


def distance(a, b):
    return math.hypot((a[0]-b[0])*111000, (a[1]-b[1])*90000)


with ZipFile(rail_zip) as z:
    rails = json.load(z.open('UTF-8/N02-21_RailroadSection.geojson'))['features']


def rail_path(line, start, end):
    graph = {}
    for feature in rails:
        props = feature['properties']
        if (props['N02_003'], props['N02_004']) not in line:
            continue
        coordinates = [tuple(reversed(p)) for p in feature['geometry']['coordinates']]
        for a, b in zip(coordinates, coordinates[1:]):
            weight = distance(a, b)
            graph.setdefault(a, {})[b] = weight
            graph.setdefault(b, {})[a] = weight
    origin = min(graph, key=lambda p: distance(start, p))
    dest = min(graph, key=lambda p: distance(end, p))
    assert distance(origin, start) < 140 and distance(dest, end) < 140
    queue, best, parent = [(0, origin)], {origin: 0}, {}
    while queue:
        cost, a = heapq.heappop(queue)
        if a == dest:
            path = [a]
            while path[-1] != origin:
                path.append(parent[path[-1]])
            return path[::-1]
        if cost != best[a]:
            continue
        for b, weight in graph[a].items():
            if cost+weight < best.get(b, math.inf):
                best[b] = cost+weight
                parent[b] = a
                heapq.heappush(queue, (cost+weight, b))
    raise ValueError('Rail graph is disconnected')


shinjuku, otsuki, kawaguchiko = (35.68995,139.7006), (35.61287,138.94225), (35.49803,138.76871)
train = rail_path({('中央線','東日本旅客鉄道')}, shinjuku, otsuki)
fuji = rail_path({('大月線','富士急行'),('河口湖線','富士急行')}, otsuki, kawaguchiko)
assert distance(train[-1], fuji[0]) < 100
train += fuji if train[-1] != fuji[0] else fuji[1:]

with ZipFile(bus_zip) as z:
    def read(name):
        return list(csv.DictReader(io.TextIOWrapper(z.open(name+'.txt'), encoding='utf-8-sig')))

    route = next(r['route_id'] for r in read('routes') if r['route_long_name']=='河口湖周遊バス')
    trip_ids = {t['trip_id'] for t in read('trips') if t['route_id']==route}
    stops = {row['stop_id']: row for row in read('stops')}
    visits = {}
    for row in read('stop_times'):
        if row['trip_id'] in trip_ids:
            visits.setdefault(row['trip_id'], []).append(row)
    sequence = max(visits.values(), key=len)
    ordered = [stops[row['stop_id']] for row in sorted(sequence, key=lambda r: int(r['stop_sequence']))]
    assert ordered[0]['stop_name']==ordered[-1]['stop_name']=='河口湖駅'
    stop = next(i for i, row in enumerate(ordered) if row['stop_name']=='河口湖自然生活館')
    assert stop >= 10 and len(ordered)-stop >= 10


def street(profile, waypoints):
    points = ';'.join(f'{lon},{lat}' for lat, lon in waypoints)
    url = f'https://routing.openstreetmap.de/routed-{profile}/route/v1/driving/{points}?overview=full&geometries=geojson'
    with urlopen(url, timeout=35) as response:
        data = json.load(response)
    assert data['code']=='Ok' and all(w['distance']<80 for w in data['waypoints'])
    return [p[::-1] for p in data['routes'][0]['geometry']['coordinates']]


def bus_path(rows):
    return street('car', [(float(r['stop_lat']),float(r['stop_lon'])) for r in rows])


bus_out, bus_back = bus_path(ordered[:stop+1]), bus_path(ordered[stop:])
park, lake = (35.52329,138.746537), (35.52289,138.7465)
to_park = street('foot', [bus_out[-1],park])
to_lake = street('foot', [park,lake])
to_bus = street('foot', [lake,bus_back[0]])
to_bus_from_station = street('foot', [train[-1],bus_out[0]])
to_train = street('foot', [bus_back[-1],train[-1]])
to_gyoen = street('foot', [train[0],(35.6852,139.7101)])
osm = 'https://www.openstreetmap.org/copyright'
walk = lambda path: dict(kind='WALKING',path=path,source=osm)
bus = lambda path: dict(kind='BUS',path=path,line='Red Line',source=fujikyu,alternative='Road path matched to Fujikyu’s published stop order; not an operator-supplied shape.')
rail = lambda path: dict(kind='TRAIN',path=path,line='Fuji Excursion',source=mlit)
result = {
    'places': dict(shinjuku=['Shinjuku Station',*train[0]],kawaguchiko=['Kawaguchiko Station',*train[-1]],park=['Oishi Park',*park],lake=['Lake Kawaguchi · Oishi waterfront',*lake,True]),
    'legs': {'shinjuku:kawaguchiko':[rail(train)],'kawaguchiko:shinjuku':[rail(train[::-1])],
             'kawaguchiko:park':[walk(to_bus_from_station),bus(bus_out),walk(to_park)],
             'park:lake':[walk(to_lake)],'lake:kawaguchiko':[walk(to_bus),bus(bus_back),walk(to_train)],
             'shinjuku:gyoen':[dict(**walk(to_gyoen),alternative='Walking option from Shinjuku Station. No mode is specified in Google Sheets.')]}
}
for parts in result['legs'].values():
    for before, after in zip(parts, parts[1:]):
        assert distance(before['path'][-1],after['path'][0]) < 80
Path(output).write_text('// MLIT N02 rail data; Fujikyu Bus GTFS stop order; road/foot paths © OpenStreetMap contributors (ODbL).\n'
                        '// Rebuild with scripts/build-fuji-routes.py. Geometry only, not a 2027 timetable.\n'
                        'window.fujiRoutes = '+json.dumps(result,ensure_ascii=False,separators=(',',':'))+';\n')
