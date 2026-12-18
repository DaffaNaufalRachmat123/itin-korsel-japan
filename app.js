'use strict';

const $ = id => document.getElementById(id);
const normalize = value => String(value ?? '').trim().normalize('NFKC').replace(/\s+/g, ' ').toLowerCase();
const months = ['january','february','march','april','may','june','july','august','september','october','november','december'];
const colors = {WALKING:'#087d31',TRAIN:'#003bd6',SUBWAY:'#b00049',SHINKANSEN:'#7900ad',BUS:'#a54500',TAXI:'#805218',KTX:'#7900ad',AREX:'#007b8c',FLIGHT:'#466580'};
const subwayRelations = new Set([2411153,8028808,444881,443279,443272,443281,443269,8015932]);
const storageKey = 'korsel-japan-sheets-v2';
const routingCacheKey = 'korsel-japan-routing-v1';
const modeNames={WALKING:'Walking',TRAIN:'Train',TRAM:'Tram',SUBWAY:'Subway',SHINKANSEN:'Shinkansen',KTX:'KTX',AREX:'AREX',BUS:'Bus',TAXI:'Taxi',FLIGHT:'Flight'};
const modesFor = parts => parts.map(part=>modeNames[part.kind] || part.kind).filter((mode,i,modes)=>i===0 || mode!==modes[i-1]).join(' → ');
const formatNumber = new Intl.NumberFormat('en-GB');
const dateLabel = new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});
const dayLabel = new Intl.DateTimeFormat('en-GB',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});

function parseCsv(text) {
  const lines = []; let row = [], field = '', quoted = false;
  for (let i=0;i<text.length;i++) {
    const c = text[i];
    if (c==='"') {
      if (quoted && text[i+1]==='"') { field+='"'; i++; }
      else quoted=!quoted;
    } else if (!quoted && (c===',' || c==='\n' || c==='\r')) {
      row.push(field); field='';
      if (c!==',') { lines.push(row); row=[]; if (c==='\r' && text[i+1]==='\n') i++; }
    } else field+=c;
  }
  if (quoted) throw new Error('Incomplete CSV.');
  if (row.length || field) lines.push([...row,field]);
  return lines;
}

function tripDate(value) {
  const source = value.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(source);
  const named = /^(\d{1,2})[ -]([A-Za-z]{3,9})(?:[ -](\d{4}))?$/.exec(source);
  const name = named?.[2].toLowerCase();
  const month = iso ? +iso[2] : months.findIndex(m=>name===m || name===m.slice(0,3))+1;
  const day = iso ? +iso[3] : named ? +named[1] : 0;
  let year = iso ? +iso[1] : named ? +(named[3] || 2027) : 0;
  // The original workbook has a known April 2026 typo. Do not alter other years.
  if (year===2026 && month===4 && day>=1 && day<=5) year=2027;
  const date = new Date(Date.UTC(year,month-1,day));
  if (!month || !day || date.getUTCFullYear()!==year || date.getUTCMonth()+1!==month || date.getUTCDate()!==day) return null;
  return date.toISOString().slice(0,10);
}

function readItinerary(csv) {
  const [header,...lines] = parseCsv(csv.replace(/^\ufeff/,''));
  if (['date','start','end','activity','vendor','price idr','price krw/jpy','remarks'].some((key,i)=>normalize(header?.[i])!==key)) throw new Error('The Google Sheets columns do not match the itinerary template.');
  const groups = new Map();
  for (const [index,line] of lines.entries()) {
    const [label='',start='',end='',activity='',vendor='',idr='',local='',remarks=''] = line;
    if (!activity.trim()) continue;
    if (/^(?:date|tanggal)$/.test(normalize(label)) && /^(?:activity|aktivitas)$/.test(normalize(activity))) continue;
    const iso = tripDate(label);
    if (!iso) throw new Error(`Unrecognized date on row ${index+2}.`);
    if (iso<'2027-03-24' || iso>'2027-04-05') continue;
    const time=sheetTime(start);
    if (!time) throw new Error(`Invalid start time on row ${index+2}.`);
    const record = {id:index+2, iso, start:time,end:sheetTime(end) || end,activity,vendor,idr,local,remarks};
    // Preserve sheet order within a day, including transfers and same-place activities.
    if (!groups.has(iso)) groups.set(iso,[]);
    groups.get(iso).push(record);
  }
  if (!groups.size) throw new Error('No itinerary activities to display.');
  return new Map([...groups].sort(([a],[b])=>a.localeCompare(b)));
}

function sheetTime(value) {
  const m=/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i.exec(value.trim());
  if (!m || +m[2]>59 || (m[3] ? +m[1]<1 || +m[1]>12 : +m[1]>23)) return '';
  const hour=m[3] ? +m[1]%12+(m[3].toLowerCase()==='pm'?12:0) : +m[1];
  return `${String(hour).padStart(2,'0')}:${m[2]}`;
}

const baseline = readItinerary(window.workbookCsv);
const rowKey = row => [row.activity,row.vendor].map(normalize).join('|');
const legKey=(from,to,rows)=>JSON.stringify([from.position,to.position,rows.map(row=>[rowKey(row),row.start,row.end,normalize(row.remarks)])]);
const routeText=row=>/→|\b(?:transport|bus|walking|subway|metro|train|fuji excursion|taxi)\b|jalan kaki|perjalanan|kembali ke/.test(normalize(`${row.activity} ${row.vendor}`));
const legHints=rows=>rows.filter(routeText).map(row=>`${row.activity} ${row.vendor}`);
const liveRoutes = new Map(), livePlaces = new Map(), googleRoadPaths = new Map();
const roadKey = g => `${g.mode}:${g.from.join(',')}:${g.to.join(',')}`;
const roadDistM = (a,b) => Math.hypot((a[0]-b[0])*111000,(a[1]-b[1])*111000*Math.cos((a[0]+b[0])*Math.PI/360));
function applyGoogleRoad(part) {
  if (!part?.google) return part;
  const g=part.google, hit=googleRoadPaths.get(roadKey(g));
  if (hit) return {...part,path:hit,provider:'google'};
  if (g.mode==='WALKING') {
    const rev=googleRoadPaths.get(`${g.mode}:${g.to.join(',')}:${g.from.join(',')}`);
    if (rev) return {...part,path:[...rev].reverse(),provider:'google'};
  }
  return part;
}
let hydrateGen=0;
function scheduleRoadHydration() {
  const myDate=date, myGen=++hydrateGen;
  if (!activeDay?.geometry?.some(part=>part.google && part.provider!=='google')) return;
  hydrateGoogleRoads([activeDay]).then(updated=>{
    if (updated && myGen===hydrateGen && date===myDate) {
      activeDay=enrich(date,data.get(date));
      drawMap();
    }
  });
}
async function hydrateGoogleRoads(days,{minMeters=0}={}) {
  if (!map || typeof window.google?.maps?.importLibrary!=='function' || !window.itinerarySyncRouting?.fetchRoadPath) return 0;
  const todo=new Map();
  for (const day of days) for (const part of day.geometry || []) {
    const g=part.google;
    if (!g || part.provider==='google') continue;
    const key=roadKey(g), revKey=`${g.mode}:${g.to.join(',')}:${g.from.join(',')}`;
    if (googleRoadPaths.has(key) || (g.mode==='WALKING' && googleRoadPaths.has(revKey))) continue;
    if (roadDistM(g.from,g.to)<minMeters) continue;
    if (!todo.has(key) && !(g.mode==='WALKING' && todo.has(revKey))) todo.set(key,g);
  }
  if (!todo.size) return 0;
  let updated=0, quota=false;
  const router=window.itinerarySyncRouting;
  await router.run([...todo].map(([key,g])=>async()=>{
    if (quota) return;
    try {
      const path=await router.withTimeout(router.fetchRoadPath({from:g.from,to:g.to,mode:g.mode,region:'jp'}));
      if (path?.length>=2) {googleRoadPaths.set(key,path); updated++;}
    } catch (error) {
      if (/quota|RESOURCE_EXHAUSTED/i.test(String(error))) quota=true;
    }
  }),2);
  return updated;
}
try {
  const cached=JSON.parse(localStorage.getItem(routingCacheKey));
  if (cached && Date.now()-cached.time<7*86400000 && cached.time<=Date.now()) {
    for (const [k,v] of cached.places || []) livePlaces.set(k,v);
    for (const [k,v] of cached.routes || []) liveRoutes.set(k,v);
  }
} catch { /* Routing cache is optional. */ }
function saveRoutingCache() {
  try {
    localStorage.setItem(routingCacheKey,JSON.stringify({
      time:Date.now(),
      places:[...livePlaces].slice(-80),
      routes:[...liveRoutes].slice(-80)
    }));
  } catch { /* Local storage is optional. */ }
}
const identities = new Map();
for (const rows of baseline.values()) for (const row of rows) {
  const key = rowKey(row);
  identities.set(key,identities.has(key)?null:row.id);
}

function referenceId(row) { return identities.get(rowKey(row)); }
function fujiStop(row) {
  const activity=normalize(row.activity), vendor=normalize(row.vendor);
  if (vendor==='fuji excursion') {
    if (/→\s*kawaguchiko$/.test(activity)) return 'kawaguchiko';
    if (/→\s*shinjuku$/.test(activity)) return 'shinjuku';
  }
  if (/^hotel\s*→\s*shinjuku station$/.test(vendor)) return 'shinjuku';
  if (vendor==='red line bus') {
    if (/→\s*oishi park$/.test(activity)) return 'park';
    if (/kawaguchiko station$/.test(activity)) return 'kawaguchiko';
  }
  if (vendor==='oishi park') return 'park';
  if (vendor==='lake kawaguchi') return 'lake';
  if (vendor==='shinjuku gyoen national garden') return 'gyoen';
  return null;
}
function march31Stop(row) {
  const activity=normalize(row.activity), vendor=normalize(row.vendor), remarks=normalize(row.remarks);
  if (/kiyomizu/.test(vendor) || (/kiyomizu/.test(activity) && !activity.includes('→'))) return 'kiyomizu';
  if (/nishinomaru/.test(`${activity} ${vendor}`)) return 'nishinomaru';
  if (/osaka castle park/.test(`${activity} ${vendor}`)) return 'castle';
  if (/osaka castle/.test(`${activity} ${vendor}`) && /makan siang|lunch|restoran|restaurant/.test(`${activity} ${vendor}`)) return 'lunch';
  if (/kema sakuranomiya/.test(vendor)) return 'sakuranomiya';
  if (/expocity/.test(vendor) && !activity.includes('→')) return 'expocity';
  if (/shinsekai|tsutenkaku/.test(`${activity} ${vendor}`)) return 'shinsekai';
  if (/sekitar hotel|kembali ke hotel|return to hotel|hotel chuo bridge/.test(`${activity} ${vendor} ${remarks}`)) return 'hotel';
  return null;
}
function april2Stop(row) {
  const activity=normalize(row.activity), vendor=normalize(row.vendor);
  if (/tokaido shinkansen/.test(vendor) || /kyoto\s*→\s*tokyo/.test(activity)) return 'tokyo_st';
  if (/kyoto station/.test(vendor) && /koper|shinkansen/.test(activity)) return 'kyoto_st';
  if (/ace inn asakusa/.test(vendor) && !activity.includes('→')) return 'hotel_tokyo';
  if (/toho cinemas hibiya|tokyo midtown hibiya/.test(vendor) && !activity.includes('→')) return 'hibiya';
  return null;
}

function placeQuery(row) {
  const activity=row.activity || '', vendor=row.vendor || '';
  for (const text of [vendor,activity]) if (text.includes('→')) return text.split('→').at(-1).trim();
  if (routeText(row)) return '';
  return vendor || activity;
}
function transport(row,id) {
  const hint=normalize(`${row.activity} ${row.vendor}`), vendor=normalize(row.vendor);
  const pending=window.pendingRows[id];
  if (/^flight\b|check-in penerbangan dan keberangkatan/.test(hint)) return ['FLIGHT','Flight'];
  if (/shinkansen/.test(normalize(row.vendor))) return ['SHINKANSEN','Shinkansen'];
  if (/\bktx\b/.test(normalize(row.vendor))) return ['KTX','KTX'];
  if (/\barex\b/.test(normalize(row.vendor))) return ['AREX','AREX'];
  if (/taksi|taxi|kakao t/.test(normalize(row.vendor))) return /\bbus\b/.test(hint)?['OPTION','Taxi / bus · not yet selected']:['TAXI','Taxi'];
  if (/\bwalking\b|jalan kaki|^walk:|berjalan menuju/.test(hint)) return ['WALKING','Walking'];
  if (/\bbus\b/.test(hint)) return /subway|metro|\bjr\b/.test(hint)?['OPTION','Bus + subway/train']:['BUS','Bus'];
  if (/metro|subway/.test(hint) && /\bjr\b|kintetsu|hankyu|tokyu/.test(hint)) return ['TRAIN',vendor.includes('/')?'Subway / train · not yet selected':'Subway + train'];
  if (/metro|subway/.test(hint)) return ['SUBWAY','Subway'];
  if (/randen/.test(hint)) return ['TRAIN','Tram + train'];
  if (/fuji excursion/.test(hint)) return ['TRAIN','Fuji Excursion'];
  if (/\bjr\b|railway/.test(hint)) return ['TRAIN',pending?'Train · line not yet confirmed':'Train'];
  if (pending || /→|perjalanan |^transport|^return to|^kembali ke/.test(hint)) return ['PENDING','Transfer · transport mode not yet confirmed'];
  return [null,''];
}

function stayPlace(row,iso,id) {
  if (id || window.routePinReferences[id] || window.areaPinReferences[id]) return null;
  const activity=normalize(row.activity), text=normalize(`${row.activity} ${row.vendor} ${row.remarks}`);
  if (activity.includes('→') && !/kembali ke hotel|return to hotel/.test(activity)) return null;
  const isStay=/hotel chuo bridge|ace inn asakusa|airbnb hongdae|kembali ke hotel|return to hotel|istirahat di hotel|sekitar hotel/.test(text);
  if (!isStay) return null;
  const approx=/sekitar hotel/.test(text);
  const hotel=text.includes('hotel chuo bridge')?window.placeRows[93]:
    text.includes('ace inn asakusa')?window.placeRows[149]:
    text.includes('airbnb hongdae')?window.placeRows[50]:
    (iso>='2027-03-30' && iso<='2027-04-02')?window.placeRows[93]:
    (iso>='2027-04-02' && iso<='2027-04-05')?window.placeRows[149]:
    (iso>='2027-03-27' && iso<='2027-03-30')?window.placeRows[50]:null;
  return hotel?[hotel[0],hotel[1],hotel[2],approx || !!hotel[3]]:null;
}
function enrich(iso,rows,{original=false}={}) {
  const koreaIndex = ['2027-03-25','2027-03-26','2027-03-27','2027-03-28','2027-03-29','2027-03-30'].indexOf(iso);
  const korea = window.koreaData[koreaIndex];
  const geometry = [];
  const sameOrder = baseline.get(iso)?.length===rows.length && rows.every((row,i)=>rowKey(row)===rowKey(baseline.get(iso)[i]));
  // A synced reorder or changed destination/transport never inherits old geometry.
  const sameNotes = sameOrder && rows.every((row,i)=>normalize(row.remarks)===normalize(baseline.get(iso)[i].remarks));
  const isFujiDay = rows.some(row=>fujiStop(row)==='kawaguchiko') && rows.some(row=>fujiStop(row)==='park');
  const isKiyomizuDay = iso==='2027-03-31' && rows.some(row=>march31Stop(row)==='kiyomizu');
  const isApril2HibiyaDay = iso==='2027-04-02' && rows.some(row=>april2Stop(row)==='hibiya');
  const nearbyFujiPlaces=isFujiDay?{'shinjuku gyoen national garden':175,'takeshita street':177,'omotesando':179,'shibuya':181,'shinjuku-tei':183,'kabukicho':184,'jr / tokyo metro':182}:{};
  const entries=rows.map((row,i)=>{
    const id=isKiyomizuDay?null:(referenceId(row) || (sameOrder ? baseline.get(iso)[i].id : null) ||
      (Object.hasOwn(nearbyFujiPlaces,normalize(row.vendor))?nearbyFujiPlaces[normalize(row.vendor)]:null));
    const matched=korea?.activities.findIndex((a,j)=>normalize(a)===normalize(row.activity) && normalize(korea.vendors[j])===normalize(row.vendor)) ?? -1;
    // Renamed vendors in the mixed day still refer to these same two locations.
    const k=iso==='2027-03-30' && id===82?1:iso==='2027-03-30' && id===85?3:matched;
    const point=k>=0?korea.stops[k]:null;
    const fuji=isFujiDay?fujiStop(row):null;
    const m31=isKiyomizuDay?march31Stop(row):null;
    const a2=isApril2HibiyaDay?april2Stop(row):null;
    const gm=window.japanGmapsRoutes;
    const place=window.fujiRoutes?.places[fuji] || gm?.march31?.places[m31] || gm?.april2?.places[a2] || window.routeAnchors[id] || window.placeRows[id] || (point && [point[1],...point[2],point[3]]) || stayPlace(row,iso,id) || livePlaces.get(`${iso}|${rowKey(row)}`);
    const known=id && (sameNotes || normalize(row.remarks)===normalize(baseline.get(iso)?.find(item=>item.id===id)?.remarks));
    const [kind,label]=transport(row,id);
    const gmapsNote=gm?.notes?.[
      m31==='kiyomizu'?'m31:kiyomizu':
      m31==='lunch'?'m31:lunch':
      m31==='sakuranomiya'?'m31:sakuranomiya':
      m31==='expocity'?'m31:expocity':
      (m31==='hotel' && i>0)?'m31:hotel_return':
      (iso==='2027-04-02' && (id===136 || id===137))?'a2:kyoto_st':
      a2==='hibiya'?'a2:hibiya':
      (a2==='hotel_tokyo' && i>15)?'a2:hotel_return':
      (fuji==='kawaguchiko' && /shinjuku|fuji excursion/.test(normalize(`${row.activity} ${row.vendor}`)))?'fuji:out':
      (fuji==='shinjuku' && /kawaguchiko/.test(normalize(row.activity)))?'fuji:back':''
    ] || null;
    const entry={...row,id,fuji,m31,a2,gmapsNote,name:place?.[0] || row.vendor || row.activity,position:place?.slice(1,3) || null,approx:!!place?.[3],kind,label,
      photo:k>=0?window.koreaPhotos[koreaIndex]?.[k]:window.japanPhotos?.[id],
      connection:known?window.japanConnections[id]:null,pending:window.pendingRows[id]};
    if (sameNotes && id) {
      const rail=window.japanRail[id];
      if (rail) rail.forEach(part=>geometry.push({...part,entry,kind:kind==='SHINKANSEN'?'SHINKANSEN':part.rel===17580262?'TRAM':subwayRelations.has(part.rel)?'SUBWAY':'TRAIN',source:`https://www.openstreetmap.org/relation/${part.rel}`}));
      const foot=window.japanWalk?.[id];
      if (foot) geometry.push({path:foot,entry,kind:'WALKING',source:'https://www.openstreetmap.org/copyright'});
      if (k>=1) for (const part of (korea.legs.find(([i])=>i===k)?.[1] || [])) {
        geometry.push({...part,entry,kind:/ktx/i.test(part.line || '')?'KTX':/arex/i.test(part.line || '')?'AREX':/subway|metro/i.test(part.line || '')?'SUBWAY':part.kind,
          source:part.osmId?`https://www.openstreetmap.org/relation/${part.osmId}`:'https://www.openstreetmap.org/copyright'});
      }
    }
    if (k>=1 && !entry.kind) {
      const names={WALKING:'Walking',TRAIN:'Train',BUS:'Bus'};
      const modes=[...new Set((korea.legs.find(([position])=>position===k)?.[1] || []).map(part=>names[part.kind]).filter(Boolean))];
      if (modes.length) { entry.kind='TRANSIT'; entry.label=modes.join(' + '); }
    }
    return entry;
  });
  if (original || !window.pinConnections) return {iso,entries,geometry,sameOrder,sameNotes};
  if (iso==='2027-03-24') entries.push({id:3.1,activity:'Arrive at Incheon (ICN) · 25 March',name:'Incheon International Airport',position:[37.4492,126.4504],start:'06:50',kind:'FLIGHT',label:'Flight · continuation from CGK'});
  const connected=[], unresolved=[];
  const baseRows=baseline.get(iso) || [];
  let previous=null, count=0, total=0;
  for (const entry of entries) {
    if (!entry.position) continue;
    if (previous && entry.position.join(',')!==previous.position.join(',')) {
      total++;
      const between=entries.slice(entries.indexOf(previous)+1,entries.indexOf(entry)+1);
      const key=legKey(previous,entry,between);
      const before=baseRows.findIndex(row=>row.id===previous.id), after=baseRows.findIndex(row=>row.id===entry.id);
      const currentTransport=between.filter(routeText).map(rowKey);
      const baseTransport=baseRows.slice(before+1,after+1).filter(routeText).map(rowKey);
      const sameLeg=before>=0 && after>before && JSON.stringify(currentTransport)===JSON.stringify(baseTransport) &&
        between.filter(routeText).every(row=>normalize(row.remarks)===normalize(baseRows.find(base=>rowKey(base)===rowKey(row))?.remarks));
      const trip=window.pinConnections[entry.id];
      const gm=window.japanGmapsRoutes;
      const fujiBase=window.fujiRoutes?.legs[`${previous.fuji}:${entry.fuji}`];
      const fujiBus=isFujiDay?gm?.fujiBus?.[`${previous.fuji}:${entry.fuji}`]:null;
      const fujiParts=fujiBase?(fujiBus?[...fujiBase,...fujiBus]:fujiBase):null;
      const m31Parts=gm?.march31?.legs[`${previous.m31}:${entry.m31}`];
      const a2OsakaKyoto=(iso==='2027-04-02' && previous.id===135 && entry.id===137)?gm?.april2?.legs['hotel_osaka:kyoto_st']:null;
      const a2Parts=a2OsakaKyoto || (isApril2HibiyaDay?(
        (previous.a2==='kyoto_st' && entry.a2==='tokyo_st')?window.pinConnections[147]?.parts:
        (previous.a2==='tokyo_st' && entry.a2==='hotel_tokyo')?window.pinConnections[149]?.parts:
        gm?.april2?.legs[`${previous.a2}:${entry.a2}`]
      ):null);
      const matchingTokyoOption=isFujiDay && before>=0 && after>before &&
        ((!currentTransport.length && [177,179,181,183,184].includes(entry.id)) ||
         (entry.id===182 && normalize(entry.activity)==='shibuya → shinjuku' && normalize(entry.vendor)==='jr / tokyo metro'));
      const tokyoParts=matchingTokyoOption && trip?.parts.map(part=>({...part,alternative:part.alternative || 'Mapped option; confirm the service and times with the operator.'}));
      const rawParts=a2Parts || m31Parts || fujiParts || liveRoutes.get(key) || ((sameNotes || sameLeg || matchingTokyoOption) && trip?.from===previous.id && !trip.unavailable?(sameNotes || sameLeg?trip.parts:tokyoParts):null);
      const parts=rawParts?.map(applyGoogleRoad);
      if (parts?.length) {
        count++;
        connected.push(...parts.map(part=>({...part,entry,from:previous})));
      } else unresolved.push({key,previous,entry,between});
    }
    previous=entry;
  }
  if (iso==='2027-04-05') {
    const from=entries.find(entry=>entry.id===195);
    const gmAirports=window.japanGmapsRoutes?.airports;
    if (from && gmAirports) {
      for (const key of ['haneda','narita']) {
        const opt=gmAirports[key];
        if (!opt?.parts?.length) continue;
        const entry={activity:`Airport option: ${opt.name}`,name:opt.name,position:opt.position,start:'—',kind:'TRAIN',label:opt.label,
          pending:'The airport, terminal, and luggage pickup point are undecided. This is an option, not a confirmed route.'};
        entries.push(entry);
        for (const part of opt.parts) connected.push({...applyGoogleRoad(part),entry,from});
      }
    } else if (from && sameNotes) {
      for (const [key,name] of [['haneda','Haneda (HND)'],['narita','Narita (NRT)']]) {
        const route=window.airportOptions?.[key];
        if (!route) continue;
        const entry={activity:`Airport option: ${name}`,name,position:route.path.at(-1),start:'—',kind:'TAXI',label:'Taxi alternative from Akihabara',pending:'The airport, terminal, and luggage pickup point are undecided. This is an option, not a confirmed route.'};
        entries.push(entry);
        connected.push({...route,entry,from});
      }
    }
  }
  const byId=new Map(entries.map(entry=>[entry.id,entry]));
  for (const entry of entries) {
    if (entry.position) continue;
    const targetId=window.routePinReferences[entry.id];
    const destination=targetId===undefined?null:byId.get(targetId);
    const area=window.areaPinReferences[entry.id];
    if (destination?.position) {
      const parts=connected.filter(part=>part.entry===destination);
      entry.mapPin={position:parts.at(-1)?.path.at(-1) || destination.position,
        note:`Approximate arrival point near ${destination.name}.`,route:parts};
    } else if (isFujiDay && window.fujiRoutes && /^(?:restoran sekitar kawaguchiko|fuji excursion)$/.test(normalize(entry.vendor))) {
      entry.mapPin={position:window.fujiRoutes.places[normalize(entry.vendor)==='fuji excursion'?'shinjuku':'lake'].slice(1,3),area:true,
        note:'Area reference only. No specific venue is confirmed.'};
    } else if (isKiyomizuDay && window.japanGmapsRoutes?.march31) {
      const nextPositioned=entries.slice(entries.indexOf(entry)+1).find(e=>e.position);
      if (/sakuranomiya/.test(normalize(`${entry.activity} ${entry.vendor}`)) && /makan malam|dinner|restoran/.test(normalize(`${entry.activity} ${entry.vendor}`))) {
        entry.mapPin={position:window.japanGmapsRoutes.march31.places.sakuranomiya.slice(1,3),area:true,note:'Area Sakuranomiya · restaurant not yet selected.'};
      } else if (routeText(entry) && nextPositioned?.position) {
        const parts=connected.filter(part=>part.entry===nextPositioned);
        entry.mapPin={position:parts.at(-1)?.path.at(-1) || nextPositioned.position,note:`Approximate arrival point near ${nextPositioned.name}.`,route:parts};
      }
    } else if (isApril2HibiyaDay && routeText(entry)) {
      const nextPositioned=entries.slice(entries.indexOf(entry)+1).find(e=>e.position);
      if (nextPositioned?.position) {
        const parts=connected.filter(part=>part.entry===nextPositioned);
        entry.mapPin={position:parts.at(-1)?.path.at(-1) || nextPositioned.position,note:`Approximate arrival point near ${nextPositioned.name}.`,route:parts};
      }
    } else if (area && byId.get(area[0])?.position) {
      entry.mapPin={position:byId.get(area[0]).position,note:area[1],area:true};
    } else if (entry.id===198 && byId.get(195)?.position) {
      entry.mapPin={position:byId.get(195).position,area:true,
        note:'Reference point in Akihabara, not a check-in location. See the Haneda and Narita airport option pins.'};
    }
  }
  return {iso,entries,geometry:connected,sameOrder,sameNotes,count,total,unresolved,isFujiDay,isKiyomizuDay,isApril2HibiyaDay};
}

function link(href,label) {
  const a=document.createElement('a'); a.href=href; a.target='_blank'; a.rel='noopener noreferrer'; a.textContent=label; return a;
}
function money(value,currency) {
  const raw=value.trim(), parts=raw.replace(/^±\s*/,'').split(/\s*[–—-]\s*/);
  const prefix={IDR:/^Rp\s*/i,KRW:/^₩\s*/,JPY:/^[¥￥]\s*/}[currency];
  if (parts.length>2 || (currency!=='IDR' && !prefix.test(parts[0]))) return null;
  const numbers=parts.map(part=>part.replace(prefix,''));
  if (!numbers.every(n=>/^\d+(?:[.,]\d{3})*$/.test(n))) return null;
  const [low,high=low]=numbers.map(n=>Number(n.replace(/[.,]/g,'')));
  return {low,high,estimate:raw.startsWith('±') || low!==high};
}
function totals(entries) {
  const symbols={IDR:'Rp',KRW:'₩',JPY:'¥'};
  const sums={}; let partial=false;
  for (const row of entries) {
    for (const [value,currency] of [[row.idr || '','IDR'],[row.local || '',row.local?.includes('₩')?'KRW':'JPY']]) {
      const n=money(value,currency);
      if (n!==null) {
        const sum=sums[currency] ||= {low:0,high:0,estimate:false};
        sum.low+=n.low; sum.high+=n.high; sum.estimate||=n.estimate;
      } else if (/\d|sesuai|belum/.test(normalize(value))) partial=true;
    }
  }
  return (Object.entries(sums).map(([c,{low,high,estimate}])=>`${estimate?'≈':''}${symbols[c]}${formatNumber.format(low)}${high!==low?`–${formatNumber.format(high)}`:''}`).join(' · ') || '—')+(partial?' · excludes costs with no amount listed':'');
}

let data=baseline, date='2027-03-25', map, popup, pinOverlay, lines=[], activeDay;
try {
  const saved=JSON.parse(localStorage.getItem(storageKey));
  if (saved?.csv && Date.now()-saved.time<7*86400000 && saved.time<=Date.now()) {
    data=readItinerary(saved.csv); $('status').textContent='Showing the last saved itinerary.';
  }
} catch { /* Local storage is optional. */ }
if (!data.has(date)) date=data.keys().next().value;

function showDetail(entry,index) {
  $('stops').querySelectorAll('button').forEach((button,i)=>button.setAttribute('aria-pressed',String(i===index)));
  const detail=$('detail'); detail.hidden=false;
  const title=document.createElement('h3'); title.textContent=entry.activity; detail.replaceChildren(title);
  const paragraph=text=>{if (text) {const p=document.createElement('p'); p.textContent=text; detail.append(p);}};
  paragraph([entry.start,entry.end,entry.vendor,entry.idr,entry.local].filter(Boolean).join(' · '));
  paragraph(entry.gmapsNote || entry.connection?.[0] || entry.label);
  paragraph(entry.mapPin?.note || (entry.id===107?'Reference point in Osaka Castle Park; restaurant not yet selected.':''));
  paragraph(entry.pending || (entry.kind && entry.kind!=='WALKING'?'Times in Google Sheets are planned, not verified schedules.':''));
  const incoming=entry.mapPin?.route || activeDay.geometry.filter(part=>part.entry===entry);
  if (incoming.some(part=>part.schematic)) paragraph('Flight lines connect airports and do not show actual flight paths.');
  for (const note of new Set(incoming.map(part=>part.alternative).filter(Boolean))) paragraph(note);
  if (incoming.length) {
    paragraph(`Route from ${incoming[0].from.name}: ${modesFor(incoming)}`);
  }
  paragraph(entry.remarks);
  if (window.pinPlaceSources[entry.id]) detail.append(link(window.pinPlaceSources[entry.id],'Map pin source ↗'));
  if (entry.connection?.length>1) {
    const sources=document.createElement('div'); sources.append('Route sources: ');
    entry.connection.slice(1).forEach((key,i)=>{const [name,url]=window.operatorSources[key]; if(i) sources.append(' · '); sources.append(link(url,name));});
    detail.append(sources);
  }
  const targetPos=pinPosition(entry);
  if (targetPos) {
    const [lat,lng]=targetPos;
    const actions=document.createElement('div');
    actions.append(link(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,'Open location in Google Maps ↗'));
    const fromPos=incoming[0]?.from?.position;
    if (fromPos && !incoming.some(part=>part.schematic)) {
      const onlyWalk=incoming.every(p=>p.kind==='WALKING'), onlyTaxi=incoming.every(p=>p.kind==='TAXI');
      const mode=onlyWalk?'walking':onlyTaxi?'driving':'transit';
      actions.append(' · ',link(`https://www.google.com/maps/dir/?api=1&origin=${fromPos[0]},${fromPos[1]}&destination=${lat},${lng}&travelmode=${mode}`,'Open route in Google Maps ↗'));
    }
    if (lat>=33 && lat<39 && lng<132) actions.append(' · ',link(`https://map.naver.com/p/search/${encodeURIComponent(entry.name)}`,'Search on NAVER Map ↗'));
    detail.append(actions);
  }
}

function render() {
  activeDay=enrich(date,data.get(date));
  $('open-print').dataset.day=date;
  $('detail').hidden=true;
  $('dates').replaceChildren(...[...data.keys()].map(iso=>{
    const button=document.createElement('button'); button.type='button'; button.textContent=dateLabel.format(new Date(iso));
    button.setAttribute('aria-pressed',String(iso===date)); button.onclick=()=>{date=iso;render(); $('dates').querySelector('[aria-pressed=true]').focus();}; return button;
  }));
  $('day-date').textContent=dayLabel.format(new Date(date));
  $('day-title').textContent=titleFor(activeDay);
  $('budget').textContent=`Recorded budget: ${totals(activeDay.entries)}`;
  $('coverage').textContent=`${activeDay.count}/${activeDay.total} main routes mapped · schedules not verified`;
  const missingPaths=activeDay.total-activeDay.count;
  if ($('reroute')) $('reroute').textContent=missingPaths>0?`↻ Re-route (${missingPaths} missing)`:'↻ Re-route';
  $('stops').replaceChildren(...activeDay.entries.map((entry,i)=>{
    const li=document.createElement('li'), button=document.createElement('button'); button.type='button'; button.className='stop'; button.setAttribute('aria-pressed','false');
    const num=document.createElement('span'), time=document.createElement('time'), name=document.createElement('span');
    num.textContent=i+1; time.textContent=entry.start; name.textContent=entry.activity;
    const incoming=activeDay.geometry.filter(part=>part.entry===entry);
    if (entry.label || entry.position || entry.pending || entry.mapPin) {
      const sub=document.createElement('small');
      sub.textContent=[entry.position && `${entry.name}${entry.approx?' (area)':''}`,entry.mapPin?.note,incoming.length?(incoming.some(part=>part.alternative)?'Option: ':'')+modesFor(incoming):entry.label,entry.pending && 'Needs confirmation'].filter(Boolean).join(' · ');
      name.append(sub);
    }
    button.append(num,time,name); li.append(button);
    button.onclick=()=>{
      showDetail(entry,i);
      const position=pinPosition(entry);
      if (map && position) {
        popup.close();
        if ((map.getZoom() ?? 0)<13) map.setZoom(15);
        map.panTo(latLng(position));
      }
    };
    return li;
  }));
  if (map) {
    drawMap();
    scheduleRoadHydration();
  }
}

const latLng = ([lat,lng])=>({lat,lng});
const pinPosition = entry => entry.position || entry.mapPin?.position;

function drawPins(pins) {
  const overlay=new google.maps.OverlayView();
  const buttons=pins.map(({entry,index,position})=>{
    const button=document.createElement('button');
    button.type='button'; button.className='map-pin'; button.dataset.number=String(index+1);
    button.classList.toggle('reference',!!entry.mapPin?.area || !!entry.approx);
    const titleText=`${index+1}. ${entry.activity}`;
    button.textContent=index+1; button.title=titleText;
    button.setAttribute('aria-label',titleText);
    button.onclick=()=>{
      showDetail(entry,index);
      const content=document.createElement('div'); content.className='popup';
      const title=document.createElement('strong'); title.textContent=titleText; content.append(title);
      if (entry.mapPin?.note) {const note=document.createElement('p'); note.textContent=entry.mapPin.note; content.append(note);}
      if (entry.photo) {
        const [url,credit,author,area]=entry.photo;
        const img=document.createElement('img'); img.src=url; img.alt=`${area?'Area ':''}${entry.name}`;
        img.onerror=()=>img.remove(); content.append(img,link(credit,`${area?'Area photo':'Photo'}: ${author} ↗`));
      }
      popup.setContent(content); popup.setPosition(position); popup.open({map});
    };
    const leader=document.createElement('span'); leader.className='pin-leader';
    return {button,leader,position:new google.maps.LatLng(position)};
  });
  const layer=document.createElement('div'); layer.className='pin-layer';
  overlay.onAdd=()=>{
    for (const {button,leader} of buttons) {
      google.maps.OverlayView.preventMapHitsAndGesturesFrom(button); layer.append(leader,button);
    }
    overlay.getPanes().overlayMouseTarget.append(layer);
  };
  overlay.onRemove=()=>layer.remove();
  overlay.draw=()=>{
    const projection=overlay.getProjection(), used=[];
    const offsets=[[0,0]];
    for (const r of [29,57,85,113]) for (let i=0;i<8;i++) {
      offsets.push([r*Math.cos(i*Math.PI/4),r*Math.sin(i*Math.PI/4)]);
    }
    for (const {button,leader,position} of buttons) {
      const point=projection.fromLatLngToDivPixel(position);
      if (!point) continue;
      const candidates=offsets.map(([dx,dy])=>[point.x+dx,point.y+dy]);
      const [x,y]=candidates.find(([x,y])=>used.every(([u,v])=>Math.hypot(x-u,y-v)>=27)) || candidates.at(-1);
      used.push([x,y]);
      button.style.left=`${x}px`; button.style.top=`${y}px`;
      leader.style.left=`${point.x}px`; leader.style.top=`${point.y}px`;
      leader.style.width=`${Math.hypot(x-point.x,y-point.y)}px`;
      leader.style.transform=`rotate(${Math.atan2(y-point.y,x-point.x)}rad)`;
    }
  };
  overlay.setMap(map);
  return overlay;
}

function drawMap() {
  popup.close(); pinOverlay?.setMap(null); lines.forEach(item=>item.setMap(null)); lines=[];
  const bounds=new google.maps.LatLngBounds();
  for (const {entry,path,kind,source,alternative,schematic} of activeDay.geometry) {
    const track=path.map(latLng); track.forEach(p=>bounds.extend(p));
    const color=colors[kind] || colors.TRAIN, arrows=['TRAIN','SUBWAY','KTX','AREX','SHINKANSEN','TRAM'].includes(kind), dashed=!!(schematic || alternative);
    const polyline=new google.maps.Polyline({map,path:track,geodesic:!!schematic,strokeColor:color,strokeWeight:arrows?5:4,strokeOpacity:dashed?0:.9,zIndex:dashed?0:arrows?2:1,
      icons:[...(dashed?[{icon:{path:'M 0,-1 0,1',scale:2.7,strokeWeight:3,strokeColor:color,strokeOpacity:1},offset:'0',repeat:'13px'}]:[]),...(arrows?[{icon:{path:google.maps.SymbolPath.FORWARD_CLOSED_ARROW,scale:2.3,fillColor:'white',fillOpacity:1,strokeColor:color,strokeOpacity:1},offset:'20%',repeat:'86px'}]:[])]});
    polyline.addListener('click',event=>{
      showDetail(entry,activeDay.entries.indexOf(entry));
      const content=document.createElement('div'); content.className='popup'; content.textContent=schematic?'Flight · schematic link between airports, not the actual flight path':alternative || entry.connection?.[0] || entry.activity;
      if (source) content.append(link(source,'View route geometry source ↗'));
      popup.setContent(content); popup.setPosition(event.latLng); popup.open({map});
    });
    lines.push(polyline);
  }
  const pins=activeDay.entries.flatMap((entry,index)=>{
    const point=pinPosition(entry);
    if (!point) return [];
    const position=latLng(point); bounds.extend(position);
    return [{entry,index,position}];
  });
  pinOverlay=drawPins(pins);
  const fit=()=>{
    if (bounds.isEmpty()) {map.setCenter({lat:35.6812,lng:139.7671}); map.setZoom(5);}
    else if (bounds.getNorthEast()?.equals(bounds.getSouthWest())) {map.setCenter(bounds.getCenter()); map.setZoom(13);}
    else map.fitBounds(bounds,70);
  };
  $('fit-map').hidden=false; $('fit-map').onclick=fit; fit();
  const missing=activeDay.entries.filter(entry=>entry.pending).length;
  $('map-note').textContent=`${pins.length} pins · ${activeDay.count}/${activeDay.total} main routes${activeDay.count<activeDay.total?' · remaining paths unavailable':''}${missing?` · ${missing} activities/options not yet confirmed`:''}`;
}

async function resolveAndRoute(targetData,targetIsos,{maxPlaces=10,maxRoutes=16}={}) {
  let refreshed=0, resolvedPlaces=0, quota=false, lastError='';
  if (!map || typeof window.google?.maps?.importLibrary!=='function') return {refreshed,resolvedPlaces,quota,lastError:'Google Maps is not ready yet.'};
  const router=window.itinerarySyncRouting;
  const lookups=new Map();
  for (const iso of targetIsos) {
    const entries=enrich(iso,targetData.get(iso)).entries;
    for (let i=0;i<entries.length;i++) {
      const entry=entries[i], next=entries[i+1];
      if (entry.position || entry.mapPin || entry.id || !entry.activity) continue;
      // Avoid creating duplicate pins on pure transport rows when the next row is already a destination.
      if (routeText(entry) && next && !routeText(next)) continue;
      const query=placeQuery(entry);
      const cacheKey=`${iso}|${rowKey(entry)}`;
      if (query && !livePlaces.has(cacheKey) && !lookups.has(cacheKey)) lookups.set(cacheKey,{query,iso});
    }
  }
  await router.run([...lookups].slice(0,maxPlaces).map(([key,{query,iso}])=>async()=>{
    if (quota) return;
    try {
      const place=await router.withTimeout(router.resolvePlace(query,iso<='2027-03-29'?'South Korea':'Japan'));
      if (place) {livePlaces.set(key,place); resolvedPlaces++;}
    } catch (error) {
      if (/quota|RESOURCE_EXHAUSTED/i.test(String(error))) quota=true;
      else lastError=error?.message || String(error);
    }
  }));
  const pending=targetIsos.flatMap(iso=>enrich(iso,targetData.get(iso)).unresolved.map(leg=>({...leg,iso,hints:legHints(leg.between)})));
  await router.run(pending.slice(0,maxRoutes).map(({key,previous,entry,between,iso,hints})=>async()=>{
    if (quota) return;
    try {
      const transport=between.find(routeText);
      const parts=await router.withTimeout(router.findRoute({from:previous.position,to:entry.position,iso,hints,departure:transport?.start || previous.end || previous.start,region:iso<='2027-03-29'?'kr':'jp'}));
      if (parts) {liveRoutes.set(key,parts); refreshed++;}
    } catch (error) {
      if (/quota|RESOURCE_EXHAUSTED/i.test(String(error))) quota=true;
      else lastError=error?.message || String(error);
    }
  }));
  if (resolvedPlaces || refreshed) saveRoutingCache();
  return {refreshed,resolvedPlaces,quota,lastError};
}

async function sync() {
  $('sync').disabled=true; if ($('reroute')) $('reroute').disabled=true;
  $('status').textContent='Fetching itinerary from Google Sheets…';
  try {
    const response=await fetch('/api/itinerary',{cache:'no-store',signal:AbortSignal.timeout(15000)});
    if (!response.ok) throw new Error((await response.json().catch(()=>({}))).error || `HTTP ${response.status}`);
    const csv=await response.text(), candidate=readItinerary(csv);
    const missingDays=[...baseline.keys()].filter(day=>!candidate.has(day));
    if (missingDays.length) throw new Error(`Missing required dates: ${missingDays.map(d=>dateLabel.format(new Date(d))).join(', ')}.`);
    $('status').textContent='Matching routes and resolving changed stops…';
    const priority=[...candidate.keys()].sort((a,b)=>Number(b===date)-Number(a===date));
    const {refreshed,quota}=await resolveAndRoute(candidate,priority);
    data=candidate; if(!data.has(date)) date=data.keys().next().value; render();
    let saved=true; try { localStorage.setItem(storageKey,JSON.stringify({time:Date.now(),csv})); } catch {saved=false;}
    $('status').textContent=`Synced ${candidate.size} dates${saved?'':' · cache unavailable'}. ${activeDay.count}/${activeDay.total} paths available for this date.${refreshed?' New Google routes cached.':''}${quota?' Google Maps quota reached.':''} Check departure times with the operators.`;
  } catch (error) { $('status').textContent=`${error.message} The previous itinerary is still displayed.`; }
  finally { $('sync').disabled=false; if ($('reroute')) $('reroute').disabled=false; }
}

async function reroute() {
  if (!data.has(date)) return;
  $('sync').disabled=true; $('reroute').disabled=true;
  const label=dateLabel.format(new Date(date));
  try {
    const before=enrich(date,data.get(date));
    if (before.unresolved.length===0) {
      // Only refresh cached live legs on this date if the user explicitly clicks Re-route.
      const dayKeys=new Set();
      let prev=null;
      for (const e of before.entries) {
        if (!e.position) continue;
        if (prev && e.position.join(',')!==prev.position.join(',')) {
          const between=before.entries.slice(before.entries.indexOf(prev)+1,before.entries.indexOf(e)+1);
          const k=legKey(prev,e,between);
          if (liveRoutes.has(k)) dayKeys.add(k);
        }
        prev=e;
      }
      if (!dayKeys.size) {
        $('status').textContent=`All ${before.count}/${before.total} paths for ${label} are already mapped from verified routes.`;
        return;
      }
      for (const k of dayKeys) liveRoutes.delete(k);
    }
    $('status').textContent=`Re-routing ${label}…`;
    const {refreshed,resolvedPlaces,quota,lastError}=await resolveAndRoute(data,[date],{maxPlaces:12,maxRoutes:16});
    render();
    $('status').textContent=`Re-routed ${label}: ${activeDay.count}/${activeDay.total} paths available${refreshed?` (${refreshed} newly mapped & cached)`:''}${resolvedPlaces?` · ${resolvedPlaces} place(s) resolved`:''}.${quota?' Google Maps quota reached.':lastError && !refreshed?` (${lastError})`:''}`;
  } catch (error) {
    $('status').textContent=`Re-route failed: ${error.message}`;
  } finally {
    $('sync').disabled=false; $('reroute').disabled=false;
  }
}

const dayTitles={'2027-03-24':'Jakarta → Incheon','2027-03-25':'Incheon → Seoul → Busan','2027-03-26':'Busan','2027-03-27':'Busan → Seoul','2027-03-28':'Seoul · Anguk & Yeouido','2027-03-29':'Seoul · Seongsu & Jamsil','2027-03-30':'Seoul → Osaka','2027-03-31':'Osaka','2027-04-01':'Osaka → Nara → Kyoto → Osaka','2027-04-02':'Osaka → Kyoto → Tokyo','2027-04-03':'Tokyo · Cherry Blossoms & Asakusa','2027-04-04':'Tokyo · Shinjuku & Shibuya','2027-04-05':'Tokyo · Toyosu & Departure'};
const titleFor=day=>day.isFujiDay?'Tokyo → Kawaguchiko → Tokyo':day.isKiyomizuDay?'Osaka → Kyoto (Kiyomizudera) → Osaka':dayTitles[day.iso] || 'Daily itinerary';
const printAreas={
  '2027-03-24':[['Jakarta · CGK',3,3],['Incheon · ICN',3.1,3.1]],
  '2027-03-25':[['Incheon → Seoul',6,8],['Busan',9,18]],
  '2027-03-27':[['Busan',36,39],['Seoul',40,46]],
  '2027-03-30':[['Seoul / Incheon',81,88],['Osaka / Kansai',90,100,[89]]],
  '2027-04-01':[['Osaka',117,117,[131,132]],['Nara',118,123],['Kyoto',124,130]],
  '2027-04-02':[['Osaka',135,135],['Kyoto',136,146],['Tokyo',147,152]]
};
function hubFor(entry,iso,areas,index) {
  const raw=entry.name || '';
  const name=raw.includes('→')?raw.split('→').at(-1).trim():raw;
  if (/soekarno|\bcgk\b/i.test(name)) return 'Jakarta (CGK)';
  if (/incheon|\bicn\b/i.test(name)) return 'Incheon (ICN)';
  if (/kansai|\bkix\b/i.test(name)) return 'Kansai (KIX)';
  if (/narita|\bnrt\b/i.test(name)) return 'Narita (NRT)';
  if (/haneda|\bhnd\b/i.test(name)) return 'Haneda (HND)';
  if (/kiyomizu|kyoto/i.test(name)) return 'Kyoto';
  if (entry.fuji && entry.fuji!=='shinjuku' && entry.fuji!=='gyoen') return 'Kawaguchiko';
  const area=areas?.find(([,lo,hi,extra=[]])=>(index>=lo && index<=hi) || extra.includes(index));
  if (area?.[0] && !/[→/]/.test(area[0])) return area[0];
  const dayTitle=dayTitles[iso] || '';
  if (dayTitle && !dayTitle.includes('→')) return dayTitle.split('·')[0].trim();
  return name;
}
window.installItineraryPrint({tripTitle:'Cherry Blossom · Korea & Japan',readDays:async(selected,withMaps)=>{
  const list=[...data].filter(([iso])=>!selected || iso===selected);
  if (withMaps) {
    const pre=list.map(([iso,rows])=>enrich(iso,rows));
    // Hydrate all walk/bus connectors for single-day PDF; for full-trip overview only long bus legs (>= 1.5 km).
    await hydrateGoogleRoads(pre,{minMeters:selected?0:1500});
  }
  return list.map(([iso,rows])=>{
  const day=enrich(iso,rows), {entries,geometry}=day;
  const number=entry=>entries.indexOf(entry)+1;
  const parts=geometry.map(part=>({...part,from:number(part.from),to:number(part.entry)}));
  const indexOfId=id=>number(entries.find(e=>e.id===id));
  const indexOfM31=key=>number(entries.find(e=>e.m31===key));
  const indexOfA2=key=>number(entries.find(e=>e.a2===key));
  const areas=day.isKiyomizuDay?[
    ['Osaka · Hotel',1,1],
    ['Kyoto · Kiyomizudera',indexOfM31('kiyomizu'),indexOfM31('kiyomizu'),[indexOfM31('kiyomizu')-1].filter(n=>n>1)],
    ['Osaka · Castle, Sakuranomiya & Shinsekai',indexOfM31('lunch'),entries.length,[indexOfM31('lunch')-1].filter(n=>n>indexOfM31('kiyomizu'))]
  ]:day.isApril2HibiyaDay?[
    ['Osaka',1,1],
    ['Kyoto',2,indexOfA2('kyoto_st')],
    ['Tokyo · Asakusa & Hibiya',indexOfA2('tokyo_st'),entries.length]
  ]:printAreas[iso]?.map(([title,from,to,extra=[]])=>[title,indexOfId(from),indexOfId(to),extra.map(indexOfId)]);
  const items=entries.map((entry,i)=>{
    const links=entry.mapPin?.route || geometry.filter(part=>part.entry===entry);
    return {number:i+1,position:pinPosition(entry),approx:entry.approx || entry.mapPin?.area,
      place:entry.name,hub:hubFor(entry,iso,areas,i+1),optional:!entry.id && /^airport option:/i.test(entry.activity),
      title:entry.activity,time:[entry.start,entry.end].filter(Boolean).join('–'),
      details:[entry.vendor,entry.mapPin?.note,links.length?modesFor(links):null,links.some(part=>part.alternative)?'Alternative route':null,entry.remarks,entry.pending,entry.idr,entry.local].filter(Boolean).join(' · ')};
  });
  const transferTitles=iso==='2027-03-25'?{[`${indexOfId(8)}:${indexOfId(9)}`]:'Seoul → Busan'}:
    iso==='2027-03-30'?{[`${indexOfId(87)}:${indexOfId(90)}`]:'Incheon (ICN) → Kansai (KIX)'}:null;
  return {iso,shortDate:dateLabel.format(new Date(iso)),date:dayLabel.format(new Date(iso)),title:titleFor(day),items,parts,areas,transferTitles,budget:totals(entries),
    note:iso==='2027-04-05'?'The airport (Haneda or Narita) and luggage pickup point are undecided.':'Itinerary times are not verified transport schedules.'};
  });
}});

$('sync').onclick=sync;
if ($('reroute')) $('reroute').onclick=reroute;
render();
window.initItineraryMap=()=>{
  window.dispatchEvent(new Event('itinerary-google-maps-ready'));
  map=new google.maps.Map($('map'),{center:{lat:36.5,lng:131},zoom:5,maxZoom:17,streetViewControl:false,mapTypeControl:false,fullscreenControl:true,clickableIcons:false});
  popup=new google.maps.InfoWindow(); drawMap(); scheduleRoadHydration();
};
window.gm_authFailure=()=>{$('map-note').textContent='Google Maps rejected the key or domain. The itinerary is still available.';};
// Public browser key for itin-korsel-japan. Restrict the deployed domain in Google Cloud.
const mapParams=new URLSearchParams({key:'AIzaSyBWsYheRNX8MmEBEpgVCj-gvAgGizsH2ak',loading:'async',callback:'initItineraryMap',language:'en'});
const mapScript=document.createElement('script'); mapScript.async=true; mapScript.src=`https://maps.googleapis.com/maps/api/js?${mapParams}`;
mapScript.onerror=()=>{$('map-note').textContent='The map could not load. The itinerary is still available.';}; document.head.append(mapScript);
