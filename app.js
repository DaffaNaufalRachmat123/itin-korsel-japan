'use strict';

const $ = id => document.getElementById(id);
const normalize = value => String(value ?? '').trim().normalize('NFKC').replace(/\s+/g, ' ').toLowerCase();
const locales = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const colors = {WALKING:'#087d31',TRAIN:'#003bd6',SUBWAY:'#b00049',SHINKANSEN:'#7900ad',BUS:'#a54500',TAXI:'#805218',KTX:'#7900ad',AREX:'#007b8c',FLIGHT:'#466580'};
const subwayRelations = new Set([2411153,8028808,444881,443279,443272,443281,443269,8015932]);
const storageKey = 'korsel-japan-sheets-v2';
const modeNames={WALKING:'Jalan kaki',TRAIN:'Kereta',TRAM:'Trem',SUBWAY:'Subway',SHINKANSEN:'Shinkansen',KTX:'KTX',AREX:'AREX',BUS:'Bus',TAXI:'Taksi',FLIGHT:'Pesawat'};
const modesFor = parts => parts.map(part=>modeNames[part.kind] || part.kind).filter((mode,i,modes)=>i===0 || mode!==modes[i-1]).join(' → ');
const formatNumber = new Intl.NumberFormat('id-ID');
const dateLabel = new Intl.DateTimeFormat('id-ID',{day:'numeric',month:'short',timeZone:'UTC'});
const dayLabel = new Intl.DateTimeFormat('id-ID',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});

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
  if (quoted) throw new Error('CSV tidak lengkap.');
  if (row.length || field) lines.push([...row,field]);
  return lines;
}

function tripDate(value) {
  const source = value.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(source);
  const named = /^(\d{1,2})[ -]([A-Za-z]{3})(?:[ -](\d{4}))?$/.exec(source);
  const month = iso ? +iso[2] : named ? locales.findIndex(m=>normalize(m)===normalize(named[2]))+1 : 0;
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
  if (['date','start','end','activity','vendor','price idr','price krw/jpy','remarks'].some((key,i)=>normalize(header?.[i])!==key)) throw new Error('Kolom Google Sheets tidak sesuai template itinerary.');
  const groups = new Map();
  for (const [index,line] of lines.entries()) {
    const [label='',start='',end='',activity='',vendor='',idr='',local='',remarks=''] = line;
    if (!activity.trim()) continue;
    const iso = tripDate(label);
    if (!iso) throw new Error(`Tanggal di baris ${index+2} tidak dikenali.`);
    if (iso<'2027-03-24' || iso>'2027-04-05') continue;
    const time=sheetTime(start);
    if (!time) throw new Error(`Jam mulai di baris ${index+2} tidak valid.`);
    const record = {id:index+2, iso, start:time,end:sheetTime(end) || end,activity,vendor,idr,local,remarks};
    // Preserve sheet order within a day, including transfers and same-place activities.
    if (!groups.has(iso)) groups.set(iso,[]);
    groups.get(iso).push(record);
  }
  if (!groups.size) throw new Error('Tidak ada aktivitas perjalanan yang bisa ditampilkan.');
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
const identities = new Map();
for (const rows of baseline.values()) for (const row of rows) {
  const key = rowKey(row);
  identities.set(key,identities.has(key)?null:row.id);
}

function referenceId(row) { return identities.get(rowKey(row)); }
function transport(row,id) {
  const hint=normalize(`${row.activity} ${row.vendor}`), vendor=normalize(row.vendor);
  const pending=window.pendingRows[id];
  if (/^flight\b|check-in penerbangan dan keberangkatan/.test(hint)) return ['FLIGHT','Pesawat'];
  if (/shinkansen/.test(normalize(row.vendor))) return ['SHINKANSEN','Shinkansen'];
  if (/\bktx\b/.test(normalize(row.vendor))) return ['KTX','KTX'];
  if (/\barex\b/.test(normalize(row.vendor))) return ['AREX','AREX'];
  if (/taksi|taxi|kakao t/.test(normalize(row.vendor))) return /\bbus\b/.test(hint)?['OPTION','Taksi / bus · belum dipilih']:['TAXI','Taksi'];
  if (/\bwalking\b|jalan kaki|^walk:|berjalan menuju/.test(hint)) return ['WALKING','Jalan kaki'];
  if (/\bbus\b/.test(hint)) return /subway|metro|\bjr\b/.test(hint)?['OPTION','Bus + subway/kereta']:['BUS','Bus'];
  if (/metro|subway/.test(hint) && /\bjr\b|kintetsu|hankyu|tokyu/.test(hint)) return ['TRAIN',vendor.includes('/')?'Subway / kereta · belum dipilih':'Subway + kereta'];
  if (/metro|subway/.test(hint)) return ['SUBWAY','Subway'];
  if (/randen/.test(hint)) return ['TRAIN','Trem + kereta'];
  if (/\bjr\b|railway/.test(hint)) return ['TRAIN',pending?'Kereta · jalur belum final':'Kereta'];
  if (pending || /→|perjalanan |^transport|^return to|^kembali ke/.test(hint)) return ['PENDING','Perpindahan · moda belum dikonfirmasi'];
  return [null,''];
}

function enrich(iso,rows,{original=false}={}) {
  const koreaIndex = ['2027-03-25','2027-03-26','2027-03-27','2027-03-28','2027-03-29','2027-03-30'].indexOf(iso);
  const korea = window.koreaData[koreaIndex];
  const geometry = [];
  const sameOrder = baseline.get(iso)?.length===rows.length && rows.every((row,i)=>rowKey(row)===rowKey(baseline.get(iso)[i]));
  // A synced reorder or changed destination/transport never inherits old geometry.
  const sameNotes = sameOrder && rows.every((row,i)=>normalize(row.remarks)===normalize(baseline.get(iso)[i].remarks));
  const entries=rows.map((row,i)=>{
    const id=referenceId(row) || (sameOrder ? baseline.get(iso)[i].id : null);
    const matched=korea?.activities.findIndex((a,j)=>normalize(a)===normalize(row.activity) && normalize(korea.vendors[j])===normalize(row.vendor)) ?? -1;
    // Renamed vendors in the mixed day still refer to these same two locations.
    const k=iso==='2027-03-30' && id===82?1:iso==='2027-03-30' && id===85?3:matched;
    const point=k>=0?korea.stops[k]:null;
    const place=window.routeAnchors[id] || window.placeRows[id] || (point && [point[1],...point[2],point[3]]);
    const known=id && (sameNotes || normalize(row.remarks)===normalize(baseline.get(iso)?.find(item=>item.id===id)?.remarks));
    const [kind,label]=transport(row,id);
    const entry={...row,id,name:place?.[0] || row.vendor || row.activity,position:place?.slice(1,3) || null,approx:!!place?.[3],kind,label,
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
      const names={WALKING:'Jalan kaki',TRAIN:'Kereta',BUS:'Bus'};
      const modes=[...new Set((korea.legs.find(([position])=>position===k)?.[1] || []).map(part=>names[part.kind]).filter(Boolean))];
      if (modes.length) { entry.kind='TRANSIT'; entry.label=modes.join(' + '); }
    }
    return entry;
  });
  if (original || !window.pinConnections) return {iso,entries,geometry,sameOrder,sameNotes};
  if (iso==='2027-03-24') entries.push({id:3.1,activity:'Tiba di Incheon (ICN) · 25 Maret',name:'Incheon International Airport',position:[37.4492,126.4504],start:'06:50',kind:'FLIGHT',label:'Pesawat · sambungan dari CGK'});
  const connected=[];
  let previous=null, count=0, total=0;
  for (const entry of entries) {
    if (!entry.position) continue;
    if (previous && entry.position.join(',')!==previous.position.join(',')) {
      total++;
      const trip=window.pinConnections[entry.id];
      if (sameNotes && trip?.from===previous.id && trip.parts.length && !trip.unavailable) {
        count++;
        connected.push(...trip.parts.map(part=>({...part,entry,from:previous})));
      }
    }
    previous=entry;
  }
  if (iso==='2027-04-05' && sameNotes) {
    const from=entries.find(entry=>entry.id===195);
    for (const [key,name] of [['haneda','Haneda (HND)'],['narita','Narita (NRT)']]) {
      const route=window.airportOptions?.[key];
      if (!route || !from) continue;
      const entry={activity:`Opsi bandara: ${name}`,name,position:route.path.at(-1),start:'—',kind:'TAXI',label:'Alternatif taksi dari Akihabara',pending:'Bandara, terminal dan titik ambil bagasi belum dipilih. Ini opsi, bukan perjalanan final.'};
      entries.push(entry);
      connected.push({...route,entry,from});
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
        note:`Titik tiba di area ${destination.name}.`,route:parts};
    } else if (area) {
      entry.mapPin={position:byId.get(area[0]).position,note:area[1],area:true};
    } else if (entry.id===198) {
      entry.mapPin={position:byId.get(195).position,area:true,
        note:'Titik acuan di Akihabara, bukan lokasi check-in. Lihat dua pin opsi bandara: Haneda dan Narita.'};
    }
  }
  return {iso,entries,geometry:connected,sameOrder,sameNotes,count,total};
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
  return (Object.entries(sums).map(([c,{low,high,estimate}])=>`${estimate?'≈':''}${symbols[c]}${formatNumber.format(low)}${high!==low?`–${formatNumber.format(high)}`:''}`).join(' · ') || '—')+(partial?' · belum termasuk biaya tanpa nominal':'');
}

let data=baseline, date='2027-03-25', map, popup, pinOverlay, lines=[], activeDay;
try {
  const saved=JSON.parse(localStorage.getItem(storageKey));
  if (saved?.csv && Date.now()-saved.time<7*86400000 && saved.time<=Date.now()) {
    data=readItinerary(saved.csv); $('status').textContent='Menampilkan hasil sinkronisasi tersimpan.';
  }
} catch { /* Local storage is optional. */ }
if (!data.has(date)) date=data.keys().next().value;

function showDetail(entry,index) {
  $('stops').querySelectorAll('button').forEach((button,i)=>button.setAttribute('aria-pressed',String(i===index)));
  const detail=$('detail'); detail.hidden=false;
  const title=document.createElement('h3'); title.textContent=entry.activity; detail.replaceChildren(title);
  const paragraph=text=>{if (text) {const p=document.createElement('p'); p.textContent=text; detail.append(p);}};
  paragraph([entry.start,entry.end,entry.vendor,entry.idr,entry.local].filter(Boolean).join(' · '));
  paragraph(entry.connection?.[0] || entry.label);
  paragraph(entry.mapPin?.note || (entry.id===107?'Titik acuan di Osaka Castle Park; restoran belum dipilih.':''));
  paragraph(entry.pending || (entry.kind && entry.kind!=='WALKING'?'Jam di sheet adalah rencana, bukan jadwal terverifikasi.':''));
  const incoming=entry.mapPin?.route || activeDay.geometry.filter(part=>part.entry===entry);
  if (incoming.some(part=>part.schematic)) paragraph('Garis penerbangan hanya menghubungkan bandara, bukan lintasan pesawat yang sebenarnya.');
  for (const note of new Set(incoming.map(part=>part.alternative).filter(Boolean))) paragraph(note);
  if (incoming.length) {
    paragraph(`Rute dari ${incoming[0].from.name}: ${modesFor(incoming)}`);
  }
  paragraph(entry.remarks);
  if (window.pinPlaceSources[entry.id]) detail.append(link(window.pinPlaceSources[entry.id],'Sumber titik peta ↗'));
  if (entry.connection?.length>1) {
    const sources=document.createElement('div'); sources.append('Sumber rute: ');
    entry.connection.slice(1).forEach((key,i)=>{const [name,url]=window.operatorSources[key]; if(i) sources.append(' · '); sources.append(link(url,name));});
    detail.append(sources);
  }
  if (entry.position) {
    const [lat,lng]=entry.position;
    const actions=document.createElement('div');
    actions.append(link(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,'Buka titik di Google Maps ↗'));
    if (lat>=33 && lat<39 && lng<132) actions.append(' · ',link(`https://map.naver.com/p/search/${encodeURIComponent(entry.name)}`,'Cari di NAVER Map ↗'));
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
  $('day-title').textContent=dayTitles[date] || 'Itinerary harian';
  $('budget').textContent=`Budget tercatat: ${totals(activeDay.entries)}`;
  $('coverage').textContent=`${activeDay.count}/${activeDay.total} rute utama terpetakan · bukan verifikasi jadwal`;
  $('stops').replaceChildren(...activeDay.entries.map((entry,i)=>{
    const li=document.createElement('li'), button=document.createElement('button'); button.type='button'; button.className='stop'; button.setAttribute('aria-pressed','false');
    const num=document.createElement('span'), time=document.createElement('time'), name=document.createElement('span');
    num.textContent=i+1; time.textContent=entry.start; name.textContent=entry.activity;
    const incoming=activeDay.geometry.filter(part=>part.entry===entry);
    if (entry.label || entry.position || entry.pending || entry.mapPin) {
      const sub=document.createElement('small');
      sub.textContent=[entry.position && `${entry.name}${entry.approx?' (area)':''}`,entry.mapPin?.note,incoming.length?(incoming.some(part=>part.alternative)?'Opsi: ':'')+modesFor(incoming):entry.label,entry.pending && 'Perlu konfirmasi'].filter(Boolean).join(' · ');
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
  if (map) drawMap();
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
        img.onerror=()=>img.remove(); content.append(img,link(credit,`Foto${area?' area':''}: ${author} ↗`));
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
      const content=document.createElement('div'); content.className='popup'; content.textContent=schematic?'Penerbangan · skema antarbandara, bukan lintasan aktual':alternative || entry.connection?.[0] || entry.activity;
      if (source) content.append(link(source,'Lihat sumber geometri ↗'));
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
  $('map-note').textContent=!activeDay.sameNotes?'Data sheet berubah. Lintasan lama untuk hari ini tidak dipakai.':`${pins.length} pin · ${activeDay.count}/${activeDay.total} rute utama${missing?` · ${missing} aktivitas/opsi belum final`:''}`;
}

async function sync() {
  $('sync').disabled=true; $('status').textContent='Mengambil itinerary dari Google Sheets…';
  try {
    const response=await fetch('/api/itinerary',{cache:'no-store',signal:AbortSignal.timeout(15000)});
    if (!response.ok) throw new Error((await response.json().catch(()=>({}))).error || `HTTP ${response.status}`);
    const csv=await response.text(), candidate=readItinerary(csv);
    const missingDays=[...baseline.keys()].filter(day=>!candidate.has(day));
    if (missingDays.length) throw new Error(`Tanggal inti hilang: ${missingDays.map(d=>dateLabel.format(new Date(d))).join(', ')}.`);
    const fields=['activity','vendor','remarks','start','end'];
    for (const [iso,rows] of candidate) {
      const original=baseline.get(iso) || [];
      const changed=Array.from({length:Math.max(original.length,rows.length)},(_,i)=>i)
        .find(i=>fields.some(key=>normalize(rows[i]?.[key])!==normalize(original[i]?.[key])));
      if (changed!==undefined) {
        const entry=original[changed] || rows[changed];
        throw new Error(`${dateLabel.format(new Date(iso))}, ${entry.start} – ${entry.activity}: waktu, urutan, lokasi atau rincian rute berubah. Rute baru belum diverifikasi.`);
      }
    }
    data=candidate; if(!data.has(date)) date=data.keys().next().value; render();
    let saved=true; try { localStorage.setItem(storageKey,JSON.stringify({time:Date.now(),csv})); } catch {saved=false;}
    $('status').textContent=`${candidate.size} tanggal tersinkron${saved?'':' · cache tidak tersedia'}. Jadwal belum diverifikasi.`;
  } catch (error) { $('status').textContent=`${error.message} Data sebelumnya tetap tampil.`; }
  finally { $('sync').disabled=false; }
}

const dayTitles={'2027-03-24':'Jakarta → Incheon','2027-03-25':'Incheon → Seoul → Busan','2027-03-26':'Busan','2027-03-27':'Busan → Seoul','2027-03-28':'Seoul · Anguk & Yeouido','2027-03-29':'Seoul · Seongsu & Jamsil','2027-03-30':'Seoul → Osaka','2027-03-31':'Osaka','2027-04-01':'Osaka → Nara → Kyoto → Osaka','2027-04-02':'Osaka → Kyoto → Tokyo','2027-04-03':'Tokyo · Sakura & Asakusa','2027-04-04':'Tokyo · Shinjuku & Shibuya','2027-04-05':'Tokyo · Toyosu & keberangkatan'};
const printAreas={
  '2027-03-24':[['Jakarta · CGK',3,3],['Incheon · ICN',3.1,3.1]],
  '2027-03-25':[['Incheon → Seoul',6,8],['Busan',9,18]],
  '2027-03-27':[['Busan',36,39],['Seoul',40,46]],
  '2027-03-30':[['Seoul / Incheon',81,88],['Osaka / Kansai',90,100,[89]]],
  '2027-04-01':[['Osaka',117,117,[131,132]],['Nara',118,123],['Kyoto',124,130]],
  '2027-04-02':[['Osaka',135,135],['Kyoto',136,146],['Tokyo',147,152]]
};
window.installItineraryPrint({readDays:selected=>[...data].filter(([iso])=>!selected || iso===selected).map(([iso,rows])=>{
  const {entries,geometry}=enrich(iso,rows);
  const number=entry=>entries.indexOf(entry)+1;
  const parts=geometry.map(part=>({...part,from:number(part.from),to:number(part.entry)}));
  const items=entries.map((entry,i)=>{
    const links=entry.mapPin?.route || geometry.filter(part=>part.entry===entry);
    return {number:i+1,position:pinPosition(entry),approx:entry.approx || entry.mapPin?.area,
      title:entry.activity,time:[entry.start,entry.end].filter(Boolean).join('–'),
      details:[entry.vendor,entry.mapPin?.note,links.length?modesFor(links):null,links.some(part=>part.alternative)?'Rute alternatif':null,entry.remarks,entry.pending,entry.idr,entry.local].filter(Boolean).join(' · ')};
  });
  const indexOfId=id=>number(entries.find(e=>e.id===id));
  const areas=printAreas[iso]?.map(([title,from,to,extra=[]])=>[title,indexOfId(from),indexOfId(to),extra.map(indexOfId)]);
  const transferTitles=iso==='2027-03-25'?{[`${indexOfId(8)}:${indexOfId(9)}`]:'Seoul → Busan'}:
    iso==='2027-03-30'?{[`${indexOfId(87)}:${indexOfId(90)}`]:'Incheon (ICN) → Kansai (KIX)'}:null;
  return {date:dayLabel.format(new Date(iso)),title:dayTitles[iso],items,parts,areas,transferTitles,budget:totals(entries),
    note:iso==='2027-04-05'?'Opsi Haneda/Narita belum dipilih; titik ambil bagasi belum ditentukan.':'Jam di itinerary bukan jadwal transportasi yang terverifikasi.'};
})});

$('sync').onclick=sync;
render();
window.initItineraryMap=()=>{
  window.dispatchEvent(new Event('itinerary-google-maps-ready'));
  map=new google.maps.Map($('map'),{center:{lat:36.5,lng:131},zoom:5,maxZoom:17,streetViewControl:false,mapTypeControl:false,fullscreenControl:true,clickableIcons:false});
  popup=new google.maps.InfoWindow(); drawMap();
};
window.gm_authFailure=()=>{$('map-note').textContent='Google Maps menolak key atau domain ini. Itinerary tetap tersedia.';};
// Public browser key for itin-korsel-japan. Restrict the deployed domain in Google Cloud.
const mapParams=new URLSearchParams({key:'AIzaSyBWsYheRNX8MmEBEpgVCj-gvAgGizsH2ak',loading:'async',callback:'initItineraryMap',language:'id'});
const mapScript=document.createElement('script'); mapScript.async=true; mapScript.src=`https://maps.googleapis.com/maps/api/js?${mapParams}`;
mapScript.onerror=()=>{$('map-note').textContent='Peta tidak termuat. Daftar itinerary tetap tersedia.';}; document.head.append(mapScript);
