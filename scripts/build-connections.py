"""Compile pin-to-pin itineraries and cache real street links (requires requests).

Input is the baseline stops and original rail pieces exported from the browser.
Route answers are cached by profile and waypoint list; never create straight
ground links when a router fails. Reviewed data is committed, not fetched on load.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import math
from pathlib import Path
import time

import requests

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('input', type=Path)
parser.add_argument('cache', type=Path)
args = parser.parse_args()
args.cache.mkdir(parents=True, exist_ok=True)
ROOT = Path(__file__).resolve().parents[1]
FOOT = 'https://routing.openstreetmap.de/routed-foot'
CAR = 'https://routing.openstreetmap.de/routed-car'
OSM = 'https://www.openstreetmap.org/copyright'

def gap(a, b):
    return math.hypot((a[0]-b[0])*111000,(a[1]-b[1])*111000*math.cos(math.radians(a[0])))

def decode(shape):
    if isinstance(shape, dict):
        return shape['coordinates']
    data = iter(shape)
    point = [0,0]
    coordinates = []
    for char in data:
        for i in range(2):
            bits = shift = 0
            while True:
                n = ord(char)-63
                bits |= (n & 31) << shift
                if n<32: break
                char = next(data)
                shift += 5
            point[i] += ~(bits>>1) if bits & 1 else bits>>1
            if i==0: char = next(data)
        coordinates.append([point[1]/1e6,point[0]/1e6])
    return coordinates

def street(kind, points, reason=None):
    if len(points)==2 and gap(*points)<1:
        return None
    host = FOOT if kind=='WALKING' else CAR
    coords = ';'.join(f'{lon:.6f},{lat:.6f}' for lat,lon in points)
    key = hashlib.sha256((host+coords).encode()).hexdigest()
    cached = args.cache / f'{key}.json'
    if cached.exists():
        response = json.loads(cached.read_text())
    else:
        url = 'https://valhalla1.openstreetmap.de/route'
        query = {'locations':[{'lat':lat,'lon':lon,'radius':100} for lat,lon in points],
                 'costing':'pedestrian' if kind=='WALKING' else 'auto','shape_format':'geojson'}
        for attempt in range(3):
            try:
                result = requests.get(url, params={'json':json.dumps(query,separators=(',',':'))}, headers={'User-Agent':'itin-korsel-japan route geometry build (github.com/DaffaNaufalRachmat123/itin-korsel-japan)'}, timeout=10)
                result.raise_for_status(); legs = result.json()['trip']['legs']
                coords = [coordinate for leg in legs for coordinate in decode(leg['shape'])]
                response = {'routes':[{'geometry':{'coordinates':coords}}],
                    'waypoints':[{'distance':gap(points[0],coords[0][::-1])}, *({'distance':0} for _ in points[1:-1]), {'distance':gap(points[-1],coords[-1][::-1])}]}
                break
            except (requests.RequestException, ValueError):
                if attempt==2: raise
                time.sleep(1+attempt)
        cached.write_text(json.dumps(response))
    path = [[lat,lon] for lon,lat in response['routes'][0]['geometry']['coordinates']]
    if len(path)<2 or len(response['waypoints'])!=len(points) or max(w['distance'] for w in response['waypoints'])>160:
        raise ValueError('Endpoint too far from the mapped network')
    return {'kind':kind,'path':path,'source':OSM,**({'alternative':reason} if reason else {})}

# Source pins known from the workbook; repeated hotel pins represent explicit
# starts/returns. Flight links join airport pairs only (not navigational tracks).
HOTEL = [35.72183,139.79502]
OSAKA = [34.6486,135.5050]
anchor = {3.1:[37.4492,126.4504],103:OSAKA,117:OSAKA,
          135:OSAKA,152:HOTEL,155:HOTEL,169:HOTEL,173:HOTEL,185:HOTEL}
AIRPORTS = {'haneda':[35.5494,139.7798], 'narita':[35.7732,140.3929]}
flights = {(3,3.1),(87,90)}
taxi_confirmed = {87,139,142,146}
taxi_alternatives = {109,137,157,175,185,190}
foot_only = {82,105,106,113,119,120,140,163,164,167,168,179,184}
transit_alternatives = {
    156:'Alternatif: Hibiya Line Iriya → Kayabacho, jalan ke Suitengumae, lalu Hanzomon Line → Kudanshita.',
    174:'Alternatif: Hibiya Line Iriya → Ginza, pindah ke Marunouchi Line → Shinjuku-gyoemmae.',
    185:'Alternatif: Marunouchi Line Shinjuku → Ginza, pindah ke Hibiya Line → Iriya.',
    189:'Alternatif: Hibiya Line Iriya → Hibiya, pindah dengan berjalan ke Yurakucho → Toyosu.'
}

def compile_pair(job):
    iso,a,b,parts = job
    aid,bid = a['id'],b['id']; start,end = a['position'],b['position']; label = f'{iso} {aid} → {bid}'
    try:
        if (aid,bid) in flights:
            return [bid,{'from':aid,'parts':[{'kind':'FLIGHT','path':[start,end],'schematic':True}]}]
        if gap(start,end)<1:
            return [bid,{'from':aid,'parts':[]}]
        waypoints = [start]
        output = []
        if parts:
            for part in parts:
                origin,finish = part['path'][0],part['path'][-1]
                distance = gap(waypoints[-1],origin)
                if distance>4500:
                    output.append(street('TAXI',[waypoints[-1],origin],'Alternatif taksi untuk celah lintasan; bukan bagian perjalanan kereta yang dikonfirmasi.'))
                elif distance>65:
                    output.append(street('WALKING',[waypoints[-1],origin]))
                output.append({**{k:v for k,v in part.items() if k!='id'},**({'alternative':transit_alternatives[part['id']]} if part['id'] in transit_alternatives else {})})
                waypoints.append(finish)
            distance=gap(waypoints[-1],end)
            if distance>4500:
                output.append(street('TAXI',[waypoints[-1],end],'Alternatif taksi untuk celah lintasan; bukan bagian perjalanan kereta yang dikonfirmasi.'))
            elif distance>65:
                output.append(street('WALKING',[waypoints[-1],end]))
        elif bid in taxi_confirmed:
            output.append(street('TAXI',[start,end]))
        elif bid in taxi_alternatives or (bid==84 and aid==82) or (gap(start,end)>5000 and bid not in foot_only):
            output.append(street('TAXI',[start,end],'Alternatif taksi via jalan yang dipetakan; bukan moda/jalur yang dikonfirmasi di Sheet.'))
        else:
            output.append(street('WALKING',[start,end]))
        return [bid,{'from':aid,'parts':[p for p in output if p]}]
    except (ValueError, KeyError, IndexError, requests.RequestException) as error:
        print(f'{label}: {error}',flush=True)
        return [bid,{'from':aid,'parts':[],'unavailable':True}]

def jobs(day):
    previous = None
    entries = day['entries']
    if day['date']=='2027-03-24':
        entries = [*entries, {'id':3.1,'position':anchor[3.1]}]
    pieces = day['geometry']
    for entry in entries:
        eid=entry['id']; position=anchor.get(eid,entry.get('position'))
        if not position: continue
        entry = {**entry,'position':position}
        if previous:
            pid=previous['id']
            parts = [p for p in pieces if pid<p['id']<=eid]
            yield day['date'],previous,entry,parts
        previous=entry

days = json.loads(args.input.read_text())
all_jobs = [job for day in days for job in jobs(day)]
with ThreadPoolExecutor(max_workers=2) as pool:
    results = dict(pool.map(compile_pair,all_jobs))
    airport_start = next(a['position'] for d in days for a in d['entries'] if a['id']==195)
    airport_reason = 'Opsi taksi dari Akihabara; belum termasuk tempat ambil bagasi yang belum ditentukan.'
    airports = dict(zip(AIRPORTS, pool.map(lambda end: street('TAXI',[airport_start,end],airport_reason),AIRPORTS.values())))
for key,value in results.items():
    print(key, len(value['parts']), 'missing' if value.get('unavailable') else '',flush=True)
ROOT.joinpath('connections.js').write_text('// Generated by scripts/build-connections.py. Ground geometry © OpenStreetMap contributors.\nwindow.pinConnections = '+json.dumps(results,ensure_ascii=False,separators=(',',':'))+';\nwindow.airportOptions = '+json.dumps(airports,ensure_ascii=False,separators=(',',':'))+';\n')
