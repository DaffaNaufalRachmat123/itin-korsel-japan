"""Build official MLIT N02-24 Japanese railway tracks matching Google Maps web transit routes.

- All railway/subway/monorail track geometry comes from Japanese Government MLIT N02-24 open data (no OSM).
- All walking and road/bus connectors are tagged for live Google Maps Routes API hydration in the browser
  (WALKING / DRIVING), keeping Google Maps route content strictly in memory per Google Maps Platform ToS.
- Produces geometry and Google Maps web verified reference notes; never a 2027 timetable.
"""
import heapq
import json
import math
from pathlib import Path
import sys
from zipfile import ZipFile

MLIT_ZIP = Path(sys.argv[1])
OUTPUT = Path(sys.argv[2])
MLIT_SRC = 'https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N02-v3_0.html'


def dist_m(a, b):
    return math.hypot((a[0] - b[0]) * 111000, (a[1] - b[1]) * 111000 * math.cos(math.radians((a[0] + b[0]) / 2)))


with ZipFile(MLIT_ZIP) as z:
    rails = json.load(z.open('UTF-8/N02-24_RailroadSection.geojson'))['features']


def rail_path(lines, start, end, max_snap=350):
    graph = {}
    for feat in rails:
        p = feat['properties']
        if (p['N02_003'], p['N02_004']) not in lines:
            continue
        geom = feat['geometry']
        seqs = [geom['coordinates']] if geom['type'] == 'LineString' else geom['coordinates']
        for seq in seqs:
            pts = [(round(pt[1], 5), round(pt[0], 5)) for pt in seq]
            for a, b in zip(pts, pts[1:]):
                w = dist_m(a, b)
                graph.setdefault(a, {})[b] = w
                graph.setdefault(b, {})[a] = w
    assert graph, f'No MLIT features for {lines}'
    s_cands = sorted((n for n in graph if dist_m(n, start) < max_snap), key=lambda n: dist_m(n, start))
    e_cands = sorted((n for n in graph if dist_m(n, end) < max_snap), key=lambda n: dist_m(n, end))
    assert s_cands and e_cands, f'Snap failed for {lines}: start_min={min(dist_m(n,start) for n in graph):.0f}m end_min={min(dist_m(n,end) for n in graph):.0f}m'
    pair = None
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
            pair = (sc, hit)
            break
    assert pair, f'Disconnected MLIT graph for {lines}'
    start_n, end_n = pair
    q, best, parent = [(0.0, start_n)], {start_n: 0.0}, {}
    while q:
        cost, a = heapq.heappop(q)
        if a == end_n:
            out = [a]
            while out[-1] in parent:
                out.append(parent[out[-1]])
            pts = [[p[0], p[1]] for p in reversed(out)]
            print(f'  MLIT {sorted(lines)}: {len(pts)} pts (err {dist_m(pts[0],start):.0f}m / {dist_m(pts[-1],end):.0f}m)')
            return pts
        if cost != best[a]:
            continue
        for b, w in graph[a].items():
            nc = cost + w
            if nc < best.get(b, math.inf):
                best[b] = nc
                parent[b] = a
                heapq.heappush(q, (nc, b))
    raise ValueError(f'No path in MLIT for {lines}')


def join_paths(*paths):
    out = list(paths[0])
    for p in paths[1:]:
        assert dist_m(out[-1], p[0]) < 250, f'Join gap too large: {dist_m(out[-1], p[0]):.0f}m'
        out.extend(p[1:] if out[-1] == p[0] else p)
    return out


def mk_rail(kind, line, path, alternative=None):
    part = {'kind': kind, 'path': path, 'line': line, 'source': MLIT_SRC}
    if alternative:
        part['alternative'] = alternative
    return part


def mk_google(kind, mode, a, b, line=None, alternative=None):
    part = {
        'kind': kind,
        'path': [[round(a[0], 5), round(a[1], 5)], [round(b[0], 5), round(b[1], 5)]],
        'google': {'mode': mode, 'from': [round(a[0], 5), round(a[1], 5)], 'to': [round(b[0], 5), round(b[1], 5)]},
    }
    if line:
        part['line'] = line
    if alternative:
        part['alternative'] = alternative
    return part


def opt_walk(a, b, alternative=None):
    if dist_m(a, b) < 30:
        return None
    return mk_google('WALKING', 'WALKING', a, b, alternative=alternative)


# Key places (exact coordinates)
hotel_osaka = [34.6486, 135.5050]         # Hotel Chuo Bridge
kiyomizu = [34.99467, 135.78466]          # Kiyomizu-dera Temple (Google Places exact)
kiyomizumichi = [34.99685, 135.77685]     # Kiyomizumichi bus stop (Higashioji-dori)
nanajo_keihan = [34.98960, 135.76820]     # Nanajo Keihan-mae bus stop
lunch_castle = [34.6852, 135.5292]        # Osaka Castle Park lunch area
nishinomaru = [34.6865, 135.5230]         # Nishinomaru Garden
castle = [34.6863, 135.5297]              # Osaka Castle Park
sakuranomiya = [34.7070, 135.5188]        # Kema Sakuranomiya Park
expocity = [34.8057, 135.5349]            # LaLaport EXPOCITY / 109 Cinemas Osaka EXPOCITY
shinsekai = [34.6525, 135.5063]           # Shinsekai · Tsutenkaku
kyoto_sta = [34.98574, 135.75869]         # Kyoto Station
hotel_tokyo = [35.72183, 139.79502]       # Ace Inn Asakusa
hibiya_mall = [35.67347, 139.75925]       # Tokyo Midtown Hibiya / TOHO Cinemas Hibiya
busta_shinjuku = [35.68845, 139.70055]    # Busta Shinjuku Expressway Bus Terminal
kawaguchiko_sta = [35.49803, 138.76871]   # Kawaguchiko Station
akihabara = [35.6984, 139.7730]           # Akihabara Station area

# Station coordinates from MLIT N02-24_Station.geojson
st_dobutsuen = [34.64895, 135.50389]
st_umeda = [34.70211, 135.49803]
st_esaka = [34.75789, 135.49703]
st_senrichuo_k = [34.80891, 135.49505]
st_senrichuo_m = [34.80744, 135.49461]
st_osaka_jr = [34.70169, 135.49322]
st_kyoto_jr = [34.98574, 135.75869]
st_shichijo = [34.98955, 135.76767]
st_temmabashi = [34.69039, 135.51707]
st_ogimachi = [34.70304, 135.51086]
st_tenroku = [34.71084, 135.51074]
st_yamada_h = [34.80448, 135.51573]
st_yamada_m = [34.80563, 135.51503]
st_bampaku = [34.80677, 135.53070]
st_sakura_jr = [34.70482, 135.52030]
st_shinimamiya = [34.64995, 135.50222]
st_iriya = [35.72057, 139.78448]
st_hibiya = [35.67410, 139.76085]
st_akiba_jr = [35.69772, 139.77292]
st_tokyo_jr = [35.68124, 139.76712]
st_hamamatsucho = [35.65564, 139.75712]
st_mono_hama = [35.65635, 139.75673]
st_haneda_t3 = [35.54413, 139.76845]
st_nippori_jr = [35.72822, 139.77092]
st_nippori_k = [35.72835, 139.77109]
st_takasago = [35.75083, 139.86572]
st_narita_t23 = [35.77414, 140.38676]

print('Extracting official MLIT N02-24 rail tracks...')
midosuji_umeda = rail_path({('1号線(御堂筋線)', '大阪市高速電気軌道')}, st_dobutsuen, st_umeda)
jr_kyoto = rail_path({('東海道線', '西日本旅客鉄道')}, st_osaka_jr, st_kyoto_jr)
keihan_shichijo_temma = rail_path({('京阪本線', '京阪電気鉄道')}, st_shichijo, st_temmabashi)
sakaisuji_tenroku = rail_path({('6号線(堺筋線)', '大阪市高速電気軌道')}, st_ogimachi, st_tenroku)
hankyu_senri_yamada = rail_path({('千里線', '阪急電鉄')}, st_tenroku, st_yamada_h)
monorail_yamada_bampaku = rail_path({('大阪モノレール線', '大阪モノレール')}, st_yamada_m, st_bampaku)
monorail_bampaku_senri = rail_path({('大阪モノレール線', '大阪モノレール')}, st_bampaku, st_senrichuo_m)
kitakyu_senri_esaka = rail_path({('南北線', '北大阪急行電鉄')}, st_senrichuo_k, st_esaka)
midosuji_esaka_dobutsuen = rail_path({('1号線(御堂筋線)', '大阪市高速電気軌道')}, st_esaka, st_dobutsuen)
jr_loop_sakura_shinimamiya = rail_path({('大阪環状線', '西日本旅客鉄道')}, st_sakura_jr, st_shinimamiya)
hibiya_iriya_hibiya = rail_path({('2号線日比谷線', '東京地下鉄')}, st_iriya, st_hibiya)
jr_akiba_tokyo = rail_path({('東北線', '東日本旅客鉄道')}, st_akiba_jr, st_tokyo_jr)
jr_tokyo_hamamatsucho = rail_path({('東海道線', '東日本旅客鉄道')}, st_tokyo_jr, st_hamamatsucho)
jr_yamanote_akiba_hama = join_paths(jr_akiba_tokyo, jr_tokyo_hamamatsucho)
tokyo_monorail_haneda = rail_path({('東京モノレール羽田線', '東京モノレール')}, st_mono_hama, st_haneda_t3)
jr_keihin_akiba_nippori = rail_path({('東北線', '東日本旅客鉄道')}, st_akiba_jr, st_nippori_jr)
keisei_nippori_takasago = rail_path({('本線', '京成電鉄')}, st_nippori_k, st_takasago)
keisei_takasago_narita = rail_path({('成田空港線', '京成電鉄')}, st_takasago, st_narita_t23)
keisei_skyliner = join_paths(keisei_nippori_takasago, keisei_takasago_narita)

clean = lambda arr: [p for p in arr if p]

# 31 March legs (aligned to Google Maps web recommendations!)
m31_legs = {
    'hotel:kiyomizu': clean([
        opt_walk(hotel_osaka, midosuji_umeda[0]),
        mk_rail('SUBWAY', 'Osaka Metro Midosuji Line', midosuji_umeda),
        opt_walk(midosuji_umeda[-1], jr_kyoto[0]),
        mk_rail('TRAIN', 'JR Kyoto Line Special Rapid', jr_kyoto),
        mk_google('BUS', 'DRIVING', jr_kyoto[-1], kiyomizumichi, line='Kyoto City Bus 206'),
        opt_walk(kiyomizumichi, kiyomizu),
    ]),
    'kiyomizu:lunch': clean([
        opt_walk(kiyomizu, kiyomizumichi),
        mk_google('BUS', 'DRIVING', kiyomizumichi, nanajo_keihan, line='Kyoto City Bus 206'),
        opt_walk(nanajo_keihan, keihan_shichijo_temma[0]),
        mk_rail('TRAIN', 'Keihan Main Line Limited Express', keihan_shichijo_temma),
        opt_walk(keihan_shichijo_temma[-1], lunch_castle),
    ]),
    'lunch:nishinomaru': clean([opt_walk(lunch_castle, nishinomaru)]),
    'nishinomaru:castle': clean([opt_walk(nishinomaru, castle)]),
    # Google Maps recommends walking directly (~9 min / 650m–1.4km, no transit needed)
    'castle:sakuranomiya': clean([opt_walk(castle, sakuranomiya)]),
    'sakuranomiya:expocity': clean([
        opt_walk(sakuranomiya, sakaisuji_tenroku[0]),
        mk_rail('SUBWAY', 'Osaka Metro Sakaisuji Line', sakaisuji_tenroku),
        mk_rail('TRAIN', 'Hankyu Senri Line', hankyu_senri_yamada),
        opt_walk(hankyu_senri_yamada[-1], monorail_yamada_bampaku[0]),
        mk_rail('TRAIN', 'Osaka Monorail Main Line', monorail_yamada_bampaku),
        opt_walk(monorail_yamada_bampaku[-1], expocity),
    ]),
    'expocity:hotel': clean([
        opt_walk(expocity, monorail_bampaku_senri[0]),
        mk_rail('TRAIN', 'Osaka Monorail Main Line', monorail_bampaku_senri),
        opt_walk(monorail_bampaku_senri[-1], kitakyu_senri_esaka[0]),
        mk_rail('TRAIN', 'Kita-Osaka Kyuko Namboku Line', kitakyu_senri_esaka),
        mk_rail('SUBWAY', 'Osaka Metro Midosuji Line', midosuji_esaka_dobutsuen),
        opt_walk(midosuji_esaka_dobutsuen[-1], hotel_osaka),
    ]),
    # Fallback for baseline 31 Mar (Shinsekai)
    'sakuranomiya:shinsekai': clean([
        opt_walk(sakuranomiya, jr_loop_sakura_shinimamiya[0]),
        mk_rail('TRAIN', 'JR Osaka Loop Line', jr_loop_sakura_shinimamiya),
        opt_walk(jr_loop_sakura_shinimamiya[-1], shinsekai),
    ]),
    'shinsekai:hotel': clean([opt_walk(shinsekai, hotel_osaka)]),
}

# 2 April legs (aligned to Google Maps web recommendations!)
a2_legs = {
    'hotel_osaka:kyoto_st': clean([
        opt_walk(hotel_osaka, midosuji_umeda[0]),
        mk_rail('SUBWAY', 'Osaka Metro Midosuji Line', midosuji_umeda),
        opt_walk(midosuji_umeda[-1], jr_kyoto[0]),
        mk_rail('TRAIN', 'JR Kyoto Line Special Rapid', jr_kyoto),
    ]),
    'hotel_tokyo:hibiya': clean([
        opt_walk(hotel_tokyo, hibiya_iriya_hibiya[0]),
        mk_rail('SUBWAY', 'Tokyo Metro Hibiya Line', hibiya_iriya_hibiya),
        opt_walk(hibiya_iriya_hibiya[-1], hibiya_mall),
    ]),
    'hibiya:hotel_tokyo': clean([
        opt_walk(hibiya_mall, hibiya_iriya_hibiya[-1]),
        mk_rail('SUBWAY', 'Tokyo Metro Hibiya Line', hibiya_iriya_hibiya[::-1]),
        opt_walk(hibiya_iriya_hibiya[0], hotel_tokyo),
    ]),
}

# 4 April Highway Bus alternative (Busta Shinjuku <-> Kawaguchiko Station)
fuji_bus_legs = {
    'shinjuku:kawaguchiko': [
        mk_google('BUS', 'DRIVING', busta_shinjuku, kawaguchiko_sta,
                  line='Keio / Fujikyuko Highway Bus',
                  alternative='Highway Bus option from Busta Shinjuku (~1h 46m, from ¥2,200) — faster & cheaper than Fuji Excursion train (~1h 58m, ¥4,200).'),
    ],
    'kawaguchiko:shinjuku': [
        mk_google('BUS', 'DRIVING', kawaguchiko_sta, busta_shinjuku,
                  line='Keio / Fujikyuko Highway Bus',
                  alternative='Highway Bus return to Busta Shinjuku (~1h 45m, from ¥2,200).'),
    ],
}

# 5 April Tokyo Airport rail options (Haneda & Narita, aligned to Google Maps web!)
hnd_note = 'Haneda option (~27 min, ¥720): JR Yamanote Line (Akihabara P3 → Hamamatsucho P3) + Tokyo Monorail Airport Rapid (non-stop 13 min to Terminal 3). Airport undecided.'
nrt_note = 'Narita option (~50 min, ¥2,780): JR Keihin-Tohoku Line (Akihabara P1 → Nippori P12) + Keisei Skyliner (non-stop 36 min to Terminal 2·3). Airport undecided.'
airport_options = {
    'haneda': {
        'name': 'Haneda Airport Terminal 3 (HND)',
        'label': 'JR Yamanote + Tokyo Monorail · ~27 min · ¥720',
        'position': tokyo_monorail_haneda[-1],
        'parts': clean([
            opt_walk(akihabara, jr_yamanote_akiba_hama[0], alternative=hnd_note),
            mk_rail('TRAIN', 'JR Yamanote Line', jr_yamanote_akiba_hama, alternative=hnd_note),
            opt_walk(jr_yamanote_akiba_hama[-1], tokyo_monorail_haneda[0], alternative=hnd_note),
            mk_rail('TRAIN', 'Tokyo Monorail Airport Rapid', tokyo_monorail_haneda, alternative=hnd_note),
        ]),
    },
    'narita': {
        'name': 'Narita Airport Terminal 2·3 (NRT)',
        'label': 'JR Keihin-Tohoku + Keisei Skyliner · ~50 min · ¥2,780',
        'position': keisei_skyliner[-1],
        'parts': clean([
            opt_walk(akihabara, jr_keihin_akiba_nippori[0], alternative=nrt_note),
            mk_rail('TRAIN', 'JR Keihin-Tohoku Line', jr_keihin_akiba_nippori, alternative=nrt_note),
            opt_walk(jr_keihin_akiba_nippori[-1], keisei_skyliner[0], alternative=nrt_note),
            mk_rail('TRAIN', 'Keisei Skyliner', keisei_skyliner, alternative=nrt_note),
        ]),
    },
}

# Google Maps web verified summaries shown in activity detail panel
notes = {
    'm31:kiyomizu': 'Google Maps (~1h 28m, ¥1,050): Dobutsuen-mae (P2) → Midosuji Line → Umeda/Osaka (P9) → JR Kyoto Special Rapid → Kyoto Sta. (P0) → Bus 206 (D2) → Kiyomizumichi → 11 min walk. (Alt: Sakaisuji/Hankyu + Bus 85, ~1h 39m, ¥880.)',
    'm31:lunch': 'Google Maps (~1h 32m, ¥710): Walk 9 min → Bus 206 (Kiyomizumichi → Nanajo Keihan-mae) → Shichijo (P2) → Keihan Main Line Ltd Exp → Temmabashi (P4) → walk to Osaka Castle.',
    'm31:sakuranomiya': 'Google Maps (~9 min walk, 650 m): Adjacent parks — walk directly, no train needed.',
    'm31:expocity': 'Google Maps (~49 min, ¥630): Walk to Ogimachi (P2) → Sakaisuji / Hankyu Senri Line (transfer Awaji) → Hankyu Yamada → Osaka Monorail (1 stop) → Bampakukinenkoen → 7 min walk.',
    'm31:hotel_return': 'Google Maps (~54–58 min, ¥680): Walk 8 min → Osaka Monorail (Bampakukinenkoen P4 → Senri-chuo P2) → Kita-Osaka Kyuko / Midosuji Line direct to Dobutsuen-mae (P1) → 1 min walk.',
    'a2:kyoto_st': 'Google Maps (~52 min, ¥820): Dobutsuen-mae (P2) → Midosuji Line → Umeda → Osaka Sta. (P9) → JR Kyoto Line Special Rapid → Kyoto Sta. (P0).',
    'a2:hibiya': 'Google Maps (~39 min, ¥210): Walk 16 min → Iriya (P1) → Tokyo Metro Hibiya Line direct (11 stops) → Hibiya (P1) → 3 min walk to Tokyo Midtown Hibiya.',
    'a2:hotel_return': 'Google Maps (~41 min, ¥210): Walk 4 min → Hibiya (P2) → Tokyo Metro Hibiya Line direct (11 stops) → Iriya (P2) → 16 min walk to Ace Inn Asakusa.',
    'fuji:out': 'Train: Fuji Excursion (~1h 58m, ¥4,200). Google Maps Highway Bus option: Busta Shinjuku → Keio / Fujikyuko Bus (~1h 46m, from ¥2,200) direct to Kawaguchiko Sta.',
    'fuji:back': 'Train: Fuji Excursion (~1h 58m, ¥4,200). Google Maps Highway Bus option: Kawaguchiko Sta. → Keio / Fujikyuko Bus (~1h 45m, from ¥2,200) direct to Busta Shinjuku.',
}

result = {
    'march31': {
        'places': {
            'hotel': ['Hotel Chuo Bridge', *hotel_osaka],
            'kiyomizu': ['Kiyomizu-dera Temple', *kiyomizu],
            'lunch': ['Lunch area · Osaka Castle Park', *lunch_castle, True],
            'nishinomaru': ['Nishinomaru Garden', *nishinomaru],
            'castle': ['Osaka Castle Park', *castle],
            'sakuranomiya': ['Kema Sakuranomiya Park', *sakuranomiya, True],
            'shinsekai': ['Shinsekai · Tsutenkaku', *shinsekai],
            'expocity': ['LaLaport EXPOCITY · 109 Cinemas', *expocity],
        },
        'legs': m31_legs,
    },
    'april2': {
        'places': {
            'hotel_osaka': ['Hotel Chuo Bridge', *hotel_osaka],
            'kyoto_st': ['Kyoto Station', *kyoto_sta],
            'hotel_tokyo': ['Ace Inn Asakusa', *hotel_tokyo],
            'hibiya': ['Tokyo Midtown Hibiya · TOHO Cinemas', *hibiya_mall],
        },
        'legs': a2_legs,
    },
    'fujiBus': fuji_bus_legs,
    'airports': airport_options,
    'notes': notes,
}

# Verify continuity of every single rail-to-rail connection!
for group_name, legs_dict in [('march31', m31_legs), ('april2', a2_legs), ('fujiBus', fuji_bus_legs)]:
    for leg_name, parts in legs_dict.items():
        for a, b in zip(parts, parts[1:]):
            g = dist_m(a['path'][-1], b['path'][0])
            assert g < 80, f'Gap in {group_name}/{leg_name}: {g:.1f}m'
        print(f'Verified {group_name}/{leg_name}: {len(parts)} parts, total pts={sum(len(p["path"]) for p in parts)}')

for key, ap in airport_options.items():
    parts = ap['parts']
    for a, b in zip(parts, parts[1:]):
        g = dist_m(a['path'][-1], b['path'][0])
        assert g < 80, f'Gap in airports/{key}: {g:.1f}m'
    print(f'Verified airports/{key}: {len(parts)} parts, total pts={sum(len(p["path"]) for p in parts)}')

OUTPUT.write_text(
    '// Official Japanese Government MLIT N02-24 railway tracks (no OSM); walking & bus road segments hydrated live via Google Maps Routes API.\n'
    '// Rebuild with scripts/build-gmaps-mlit-routes.py. Geometry & reference summaries only, not a 2027 timetable.\n'
    'window.japanGmapsRoutes = ' + json.dumps(result, ensure_ascii=False, separators=(',', ':')) + ';\n',
    encoding='utf-8'
)
print(f'Wrote {OUTPUT} ({OUTPUT.stat().st_size} bytes)')
