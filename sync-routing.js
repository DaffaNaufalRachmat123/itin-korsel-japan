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
  const compact=value=>norm(value).replace(/[^\p{L}\p{N}]+/gu,'');
  const genericWords=new Set(['temple','shrine','station','park','area','garden','tower','castle','market','street','district','bridge','village','museum','hall','palace','building','center','centre','mall','japan','south','korea','osaka','kyoto','tokyo','seoul','busan','nara']);
  function transitDeparture(iso,departure){
    const time=/^\d{2}:\d{2}$/.test(departure || '')?departure:'09:00';
    const target=new Date(`${iso}T${time}:00+09:00`);
    const now=Date.now(), day=86400000;
    if (!Number.isFinite(+target)) return {date:new Date(now+2*day),shifted:true};
    if (+target>=now-6*day && +target<=now+90*day) return {date:target,shifted:false};
    // Google Transit API rejects dates > ~100 days away; project onto the next matching
    // weekday (7–13 days ahead) at the same local JST/KST clock time.
    const targetDow=new Date(`${iso}T12:00:00Z`).getUTCDay();
    const probe=new Date(now+7*day);
    const probeIso=probe.toISOString().slice(0,10);
    const probeDow=new Date(`${probeIso}T12:00:00Z`).getUTCDay();
    const delta=(targetDow-probeDow+7)%7;
    const ymd=new Date(Date.parse(`${probeIso}T12:00:00Z`)+delta*day).toISOString().slice(0,10);
    return {date:new Date(`${ymd}T${time}:00+09:00`),shifted:true};
  }
  async function queryMode(Route,{from,to,travelMode,region,departureTime,allowed}){
    const {routes,fallbackInfo}=await Route.computeRoutes({origin:position(from),destination:position(to),travelMode,
      region,language:'en',fields:['path','legs'],polylineQuality:'HIGH_QUALITY',
      ...(travelMode==='TRANSIT'?{departureTime,computeAlternativeRoutes:true,
        ...(allowed?.length?{transitPreference:{allowedTransitModes:allowed}}:{})}:{})});
    return fallbackInfo?[]:(routes || []);
  }
  function extractParts(route,travelMode,from,to){
    const steps=route.legs?.flatMap(leg=>leg.steps || []) || [];
    const make=(kind,path,line)=>({kind,path:path?.map(coords),line,provider:'google'});
    const parts=travelMode==='TRANSIT'?steps.filter(s=>!(s.travelMode==='WALKING' && s.distanceMeters===0)).map(s=>{
      const line=s.transitDetails?.transitLine;
      return make(kindFor(s),s.path,line?.shortName || line?.name);
    }):[make(travelMode==='DRIVING'?'TAXI':'WALKING',route.path)];
    if (!parts.length || !parts.every(p=>p.kind && p.path?.length>=2 && p.path.every(valid) &&
        (p.path.length>2 || distance(p.path[0],p.path[1])<=200))) return null;
    if (distance(from,parts[0].path[0])>600 || distance(to,parts.at(-1).path.at(-1))>600 ||
        parts.slice(1).some((p,i)=>distance(parts[i].path.at(-1),p.path[0])>300)) return null;
    return parts;
  }
  async function findRoute({from,to,iso,hints,departure,region}){
    const groups=requirements(hints || []);
    const modes=groups.flat();
    const straight=distance(from,to);
    const inferred=!modes.length;
    const only=mode=>modes.length>0 && modes.every(m=>m===mode);
    const walkOption=groups.length===1 && modes.includes('WALKING');
    const taxiOption=groups.length===1 && modes.includes('TAXI');
    const primaryMode=inferred?(straight<=1500?'WALKING':'TRANSIT'):
      only('WALKING')?'WALKING':only('TAXI')?'DRIVING':
      (walkOption && straight<=700)?'WALKING':'TRANSIT';
    const {Route}=await google.maps.importLibrary('routes');
    const {date:departureTime,shifted}=transitDeparture(iso,departure);
    const transitModes=modes.filter(m=>m!=='WALKING' && m!=='TAXI');
    const allowed=transitModes.length?[...new Set(transitModes.flatMap(mode=>mode==='BUS'?['BUS']:mode==='SUBWAY'?['SUBWAY']:mode==='TRAM'?['LIGHT_RAIL']:rail.test(mode)?['TRAIN','SUBWAY','LIGHT_RAIL']:[]))]:null;
    const text=(hints || []).map(norm).join(' ');
    const services=[...text.matchAll(/\bbus\s+(\d+[a-z]?(?:-\d+)?)\b|\b(fuji excursion|red line)\b/g)].map(m=>m[1] || m[2]);
    const tag=(parts,note)=>note?parts.map(p=>({...p,alternative:p.alternative || note})):parts;
    const scheduleNote=shifted?'Mapped from a matching weekday schedule; confirm 2027 times with operators.':null;
    const inferredNote=inferred?'Mapped option (no transport specified in sheet); confirm with operators.':null;

    const tryTransit=async allowedModes=>{
      const routes=await queryMode(Route,{from,to,travelMode:'TRANSIT',region,departureTime,allowed:allowedModes});
      let fallback=null;
      for (const route of routes) {
        const parts=extractParts(route,'TRANSIT',from,to);
        if (!parts) continue;
        const serviceOk=!services.length || services.every(service=>parts.some(p=>norm(p.line).includes(service)));
        const strictOk=inferred || (groups.every(g=>g.some(mode=>parts.some(p=>sameMode(p.kind,mode)))) &&
          parts.every(p=>p.kind==='WALKING' || modes.some(mode=>sameMode(p.kind,mode))));
        if (strictOk && serviceOk) return tag(parts,inferredNote || scheduleNote);
        if (!fallback && serviceOk) fallback=parts;
      }
      return fallback?tag(fallback,'Alternative Google Maps route; confirm line and schedule with operators.'):null;
    };

    if (primaryMode==='TRANSIT') {
      const strictResult=await tryTransit(allowed);
      if (strictResult) return strictResult;
      if (allowed?.length && !services.length) {
        const broadResult=await tryTransit(null);
        if (broadResult) return broadResult;
      }
      if (walkOption || straight<=1500) {
        for (const route of await queryMode(Route,{from,to,travelMode:'WALKING',region})) {
          const parts=extractParts(route,'WALKING',from,to);
          if (parts) return tag(parts,inferredNote || (!walkOption?'Walking route suggested by Google Maps.':null));
        }
      }
      if (taxiOption) {
        for (const route of await queryMode(Route,{from,to,travelMode:'DRIVING',region})) {
          const parts=extractParts(route,'DRIVING',from,to);
          if (parts) return tag(parts,'Taxi option; confirm fare and route with driver.');
        }
      }
      // Google Transit API does not cover Japan; fall back to road path so manual Re-route still draws a route.
      if (region==='jp') {
        const fbMode=straight<=1500?'WALKING':'DRIVING';
        for (const route of await queryMode(Route,{from,to,travelMode:fbMode,region})) {
          const parts=extractParts(route,fbMode,from,to);
          if (parts) return tag(parts,'Google Transit API is unavailable in Japan; showing road path (open route in Google Maps for live rail/bus).');
        }
      }
      return null;
    }
    for (const route of await queryMode(Route,{from,to,travelMode:primaryMode,region})) {
      const parts=extractParts(route,primaryMode,from,to);
      if (parts) return tag(parts,inferredNote);
    }
    return null;
  }
  async function resolvePlace(query,region){
    const words=norm(query).split(/[^\p{L}\p{N}]+/u).filter(w=>w.length>2);
    if (!words.length || /^(?:hotel|restoran|restaurant|konbini|area|tbd|lunch|dinner|airport|bandara)(?:\s+(?:sekitar|near|area|tbd))?$/i.test(query) ||
        /\b(?:restoran|restaurant|hotel|konbini)\b.*\b(?:sekitar|near|tbd)\b/i.test(query)) return null;
    const {Place}=await google.maps.importLibrary('places');
    const {places=[]}=await Place.searchByText({textQuery:`${query}, ${region}`,fields:['displayName','location'],maxResultCount:3});
    const core=words.filter(w=>!genericWords.has(w));
    const check=core.length?core:words;
    const matches=places.filter(place=>{
      if (!place.location) return false;
      const d=compact(place.displayName);
      return check.every(w=>d.includes(compact(w)));
    });
    if (!matches.length) return null;
    // Accept a unique match, or multiple tightly co-located matches (e.g. temple + main hall within 600m).
    const firstPt=coords(matches[0].location);
    if (!valid(firstPt)) return null;
    if (matches.length>1 && matches.slice(1).some(m=>distance(firstPt,coords(m.location))>600)) return null;
    return [query,...firstPt,true];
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
  async function fetchRoadPath({from,to,mode='WALKING',region='jp'}){
    const {Route}=await google.maps.importLibrary('routes');
    const routes=await queryMode(Route,{from,to,travelMode:mode,region});
    for (const route of routes) {
      const path=route.path?.map(coords);
      if (path?.length>=2 && path.every(valid)) return path;
    }
    return null;
  }
  return {findRoute,fetchRoadPath,resolvePlace,requirements,run,withTimeout};
})();
