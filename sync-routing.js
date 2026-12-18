'use strict';

// Called only during a manual sync. Google content remains in memory.
window.itinerarySyncRouting = (()=>{
  const norm=value=>String(value ?? '').trim().normalize('NFKC').toLowerCase();
  const coords=p=>[typeof p?.lat==='function'?p.lat():p?.lat,typeof p?.lng==='function'?p.lng():p?.lng];
  const distance=(a,b)=>Math.hypot((a[0]-b[0])*111000,(a[1]-b[1])*111000*Math.cos(a[0]*Math.PI/180));
  const valid=p=>p.every(Number.isFinite);
  const rail=/^(?:TRAIN|SUBWAY|TRAM|KTX|AREX|SHINKANSEN)$/;
  const sameMode=(part,mode)=>part===mode || mode==='TRAIN' && rail.test(part);
  const modesFor=hint=>{
    const modes=[];
    if (/\bwalk(?:ing)?\b|jalan kaki/.test(hint)) modes.push('WALKING');
    if (/\bbus\b/.test(hint)) modes.push('BUS');
    if (/\bmetro\b|\bsubway\b/.test(hint)) modes.push('SUBWAY');
    if (/\bshinkansen\b/.test(hint)) modes.push('SHINKANSEN');
    if (/\bktx\b/.test(hint)) modes.push('KTX');
    if (/\barex\b/.test(hint)) modes.push('AREX');
    if (/\btrain\b|\brail(?:way)?\b|\bkereta\b|\bjr\b|fuji excursion|kintetsu|hankyu|tokyu/.test(hint) && !modes.some(m=>/KTX|AREX|SHINKANSEN/.test(m))) modes.push('TRAIN');
    if (/\btram\b|randen/.test(hint)) modes.push('TRAM');
    if (/\btaxi\b|\btaksi\b|kakao t/.test(hint)) modes.push('TAXI');
    return modes;
  };
  function requirements(hints){
    const groups=hints.flatMap(hint=>norm(hint).split(/\s*(?:\+|\band\b|\blalu\b|\bthen\b)\s*/)).map(modesFor).filter(g=>g.length);
    // Modes listed together without an explicit connector are options. Distinct
    // mode groups (e.g. bus + subway) must all occur in the returned route.
    return groups;
  }
  function kindFor(step){
    if (step.travelMode==='WALKING') return 'WALKING';
    const line=step.transitDetails?.transitLine;
    const type=line?.vehicle?.vehicleType || '';
    const name=norm(`${line?.name || ''} ${line?.shortName || ''}`);
    if (/\bktx\b/.test(name)) return 'KTX';
    if (/\barex\b|airport railroad/.test(name)) return 'AREX';
    if (/shinkansen/.test(name)) return 'SHINKANSEN';
    if (/BUS/.test(type)) return 'BUS';
    if (/SUBWAY|METRO/.test(type)) return 'SUBWAY';
    if (/TRAM|LIGHT_RAIL/.test(type)) return 'TRAM';
    if (/RAIL|TRAIN/.test(type)) return 'TRAIN';
    return null;
  }
  const position=([lat,lng])=>({lat,lng});
  async function findRoute({from,to,iso,hints,departure,region}){
    const groups=requirements(hints);
    const modes=groups.flat();
    if (!modes.length) return null;
    const only=mode=>modes.every(m=>m===mode);
    const travelMode=only('WALKING')?'WALKING':only('TAXI')?'DRIVING':'TRANSIT';
    if (travelMode==='TRANSIT' && modes.includes('TAXI')) return null;
    const departureTime=new Date(`${iso}T${departure}:00+09:00`);
    const now=Date.now(), day=86400000;
    if (travelMode==='TRANSIT' && (!Number.isFinite(+departureTime) || +departureTime<now-7*day || +departureTime>now+100*day)) return null;
    const {Route}=await google.maps.importLibrary('routes');
    const allowed=[...new Set(modes.flatMap(mode=>mode==='BUS'?['BUS']:mode==='SUBWAY'?['SUBWAY']:mode==='TRAM'?['LIGHT_RAIL']:rail.test(mode)?['TRAIN','SUBWAY','LIGHT_RAIL']:[]))];
    const {routes,fallbackInfo}=await Route.computeRoutes({origin:position(from),destination:position(to),travelMode,
      region,language:'en',fields:['path','legs'],polylineQuality:'HIGH_QUALITY',
      ...(travelMode==='TRANSIT'?{departureTime,computeAlternativeRoutes:true,transitPreference:{allowedTransitModes:allowed}}:{})});
    if (fallbackInfo) return null;
    for (const route of routes || []) {
      const steps=route.legs?.flatMap(leg=>leg.steps || []) || [];
      const make=(kind,path,line)=>({kind,path:path?.map(coords),line,provider:'google'});
      const parts=travelMode==='TRANSIT'?steps.filter(s=>!(s.travelMode==='WALKING' && s.distanceMeters===0)).map(s=>{
        const line=s.transitDetails?.transitLine;
        return make(kindFor(s),s.path,line?.shortName || line?.name);
      }):[make(travelMode==='DRIVING'?'TAXI':'WALKING',route.path)];
      if (!parts.length || !parts.every(p=>p.kind && p.path?.length>=2 && p.path.every(valid) &&
          (p.path.length>2 || distance(p.path[0],p.path[1])<=200))) continue;
      if (travelMode==='TRANSIT' && (!groups.every(g=>g.some(mode=>parts.some(p=>sameMode(p.kind,mode)))) ||
          parts.some(p=>p.kind!=='WALKING' && !modes.some(mode=>sameMode(p.kind,mode))))) continue;
      // If the sheet specifies a numbered bus or a named service, do not silently substitute another.
      const text=hints.map(norm).join(' ');
      const services=[...text.matchAll(/\bbus\s+(\d+[a-z]?(?:-\d+)?)\b|\b(fuji excursion|red line)\b/g)].map(m=>m[1] || m[2]);
      if (services.some(service=>!parts.some(p=>norm(p.line).includes(service)))) continue;
      if (distance(from,parts[0].path[0])>180 || distance(to,parts.at(-1).path.at(-1))>180 ||
          parts.slice(1).some((p,i)=>distance(parts[i].path.at(-1),p.path[0])>180)) continue;
      return parts;
    }
    return null;
  }
  async function resolvePlace(query,region){
    const words=norm(query).split(/[^\p{L}\p{N}]+/u).filter(w=>w.length>2);
    if (!words.length || /^(?:hotel|restoran|restaurant|konbini|area|tbd|lunch|dinner|airport|bandara)(?:\s+(?:sekitar|near|area|tbd))?$/i.test(query) ||
        /\b(?:restoran|restaurant|hotel|konbini)\b.*\b(?:sekitar|near|tbd)\b/i.test(query)) return null;
    const {Place}=await google.maps.importLibrary('places');
    const {places=[]}=await Place.searchByText({textQuery:`${query}, ${region}`,fields:['displayName','location'],maxResultCount:3});
    const matches=places.filter(place=>place.location && words.every(w=>norm(place.displayName).includes(w)));
    if (matches.length!==1) return null;
    const point=coords(matches[0].location);
    return valid(point)?[query,...point,true]:null;
  }
  async function run(tasks,limit=2){
    let i=0;
    await Promise.all(Array.from({length:Math.min(tasks.length,limit)},async()=>{
      while (i<tasks.length) await tasks[i++]();
    }));
  }
  function withTimeout(promise,ms=8000){
    let timer;
    return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Route request timed out')),ms);})])
      .finally(()=>clearTimeout(timer));
  }
  return {findRoute,resolvePlace,requirements,run,withTimeout};
})();
