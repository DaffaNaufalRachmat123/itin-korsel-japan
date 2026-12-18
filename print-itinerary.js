'use strict';

// Shared by both itinerary sites. Print uses the exact geometry supplied by each app.
window.installItineraryPrint = ({readDays,tripTitle}) => {
  const trigger=document.getElementById('open-print');
  const make=(tag,text,cls)=>{
    const node=document.createElement(tag);
    if (text) node.textContent=text;
    if (cls) node.className=cls;
    return node;
  };
  const dialog=make('dialog',null,'trip-print');
  dialog.setAttribute('aria-label','Itinerary print preview');
  const toolbar=make('div',null,'trip-print-toolbar');
  const scroll=make('div',null,'trip-print-scroll');
  scroll.tabIndex=0; scroll.setAttribute('role','region'); scroll.setAttribute('aria-label','PDF preview contents');
  const paper=make('div',null,'trip-print-paper');
  const choice=make('select'); choice.setAttribute('aria-label','Dates and layout to print');
  for (const [value,label] of [
    ['overview','All dates (1 overview map + text)'],
    ['all','All dates (maps per date)'],
    ['day','Current date']
  ]) choice.add(new Option(label,value));
  choice.value='day';
  const format=make('select'); format.setAttribute('aria-label','Print format');
  for (const [value,label] of [
    ['color','Color map + timeline'],
    ['mono','Grayscale map + timeline'],
    ['text','Timeline only']
  ]) format.add(new Option(label,value));
  const save=make('button','Print / Save PDF'), close=make('button','Close');
  const status=make('span'); status.setAttribute('role','status');
  toolbar.append(choice,format,save,close,status); scroll.append(paper); dialog.append(toolbar,scroll); document.body.append(dialog);
  // 190mm at 96 CSS pixels per inch: A4 minus the two 10mm margins.
  const width=718, gap=12;
  const modes={WALKING:['Walking','#087d31'],TRAIN:['Train','#003bd6',1],SUBWAY:['Subway','#a10048',1],
    TRAM:['Tram','#2654ad',1],KTX:['KTX','#7900ad',1],SHINKANSEN:['Shinkansen','#7900ad',1],
    AREX:['AREX','#007b8c',1],BUS:['Bus','#a54500'],TAXI:['Taxi','#805218'],FLIGHT:['Flight (schematic)','#466580']};
  const svg=(tag,attrs)=>{
    const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,value);
    return node;
  };
  let generation=0, current, renderController;
  const reset=()=>{generation++; renderController?.abort(); paper.replaceChildren(); scroll.scrollTop=0;};
  const mercator=([lat,lng])=>[(lng+180)*256/360,(.5-Math.asinh(Math.tan(lat*Math.PI/180))/(2*Math.PI))*256];
  const valid=p=>p?.length===2 && p.every(Number.isFinite);
  const haversineKm=([a1,o1],[a2,o2])=>{
    const r=6371, dLat=(a2-a1)*Math.PI/180, dLng=(o2-o1)*Math.PI/180;
    const s=Math.sin(dLat/2)**2+Math.cos(a1*Math.PI/180)*Math.cos(a2*Math.PI/180)*Math.sin(dLng/2)**2;
    return 2*r*Math.asin(Math.min(1,Math.sqrt(s)));
  };
  const geodesicPath=(from,to,steps=28)=>{
    const [a1,o1]=from.map(v=>v*Math.PI/180), [a2,o2]=to.map(v=>v*Math.PI/180);
    const v1=[Math.cos(a1)*Math.cos(o1),Math.cos(a1)*Math.sin(o1),Math.sin(a1)];
    const v2=[Math.cos(a2)*Math.cos(o2),Math.cos(a2)*Math.sin(o2),Math.sin(a2)];
    const omega=Math.acos(Math.max(-1,Math.min(1,v1[0]*v2[0]+v1[1]*v2[1]+v1[2]*v2[2])));
    if (omega<1e-4) return [from,to];
    const sinW=Math.sin(omega), out=[];
    for (let i=0;i<=steps;i++) {
      const t=i/steps, k1=Math.sin((1-t)*omega)/sinW, k2=Math.sin(t*omega)/sinW;
      const x=k1*v1[0]+k2*v2[0], y=k1*v1[1]+k2*v2[1], z=k1*v1[2]+k2*v2[2];
      out.push([Math.atan2(z,Math.hypot(x,y))*180/Math.PI,Math.atan2(y,x)*180/Math.PI]);
    }
    return out;
  };
  const simplifyScreen=(points,minDist=.75)=>{
    if (points.length<=2) return points;
    const out=[points[0]];
    for (let i=1;i<points.length-1;i++) {
      const prev=out.at(-1), pt=points[i];
      if (Math.hypot(pt[0]-prev[0],pt[1]-prev[1])>=minDist) out.push(pt);
    }
    out.push(points.at(-1));
    return out;
  };
  const fit=({pins,parts},w,h,padX=22,padY=22)=>{
    let left=Infinity, right=-Infinity, top=Infinity, bottom=-Infinity;
    for (const path of [pins.map(pin=>pin.position),...parts.map(part=>part.path)]) for (const position of path) {
      const [x,y]=mercator(position);
      left=Math.min(left,x); right=Math.max(right,x); top=Math.min(top,y); bottom=Math.max(bottom,y);
    }
    if (!Number.isFinite(left)) return null;
    const cx=(left+right)/2, cy=(top+bottom)/2;
    const zoom=Math.max(0,Math.min(21,
      Math.log2(Math.min((w-padX*2)/Math.max(right-left,1e-9),(h-padY*2)/Math.max(bottom-top,1e-9)))));
    return {cx,cy,zoom};
  };
  const panelHeight=(panel,w,base)=>{
    // Use the taller A4 canvas when height, rather than width, limits the map.
    const normal=fit(panel,w,base), tall=fit(panel,w,484);
    if (!normal || !tall || tall.zoom-normal.zoom<.18) return base;
    return Math.min(484,Math.ceil(44+(base-44)*2**(tall.zoom-normal.zoom)));
  };
  const loadGoogleMaps=signal=>new Promise(resolve=>{
    if (window.google?.maps?.Map) {resolve(window.google.maps); return;}
    const ready=()=>finish(window.google?.maps);
    const abort=()=>finish(null);
    const timer=setTimeout(abort,12000);
    function finish(maps) {
      clearTimeout(timer); signal.removeEventListener('abort',abort);
      window.removeEventListener('itinerary-google-maps-ready',ready); resolve(maps);
    }
    signal.addEventListener('abort',abort,{once:true});
    window.addEventListener('itinerary-google-maps-ready',ready,{once:true});
  });

  function mountGoogleBasemap({backdrop,frame,center,rasterZoom,magnify,w,h,signal,fallbackText}) {
    return async()=>{
      try {
        const maps=await loadGoogleMaps(signal);
        if (signal.aborted) return false;
        if (maps) {
          const mount=make('div',null,'trip-print-map-mount trip-print-map-loading');
          mount.style.width=`${w/magnify}px`; mount.style.height=`${h/magnify}px`;
          mount.style.setProperty('--trip-map-zoom',magnify); backdrop.append(mount);
          const resize=()=>mount.style.setProperty('--trip-preview-scale',frame.getBoundingClientRect().width/w);
          const observer=new ResizeObserver(resize); observer.observe(frame); resize();
          const map=new maps.Map(mount,{center,zoom:rasterZoom,renderingType:'RASTER',mapTypeId:'roadmap',
            disableDefaultUI:true,gestureHandling:'none',keyboardShortcuts:false,clickableIcons:false});
          signal.addEventListener('abort',()=>{observer.disconnect(); maps.event.clearInstanceListeners(map); mount.remove();},{once:true});
          // Keep the rendered Google map and its attribution in the document for browser printing.
          const ready=await new Promise(resolve=>{
            const abort=()=>finish(false);
            const finish=ready=>{clearTimeout(timer); clearInterval(check); signal.removeEventListener('abort',abort); resolve(ready);};
            const timer=setTimeout(abort,15000);
            // Wait for full coverage and the built-in attribution, not just the first tile event.
            const check=setInterval(()=>{
              if (mount.querySelector('.gm-err-container')) {finish(false); return;}
              if (!mount.querySelector('a[href*="google.com/maps"] img')?.naturalWidth || !mount.textContent.includes('©')) return;
              const covered=[...mount.querySelectorAll('img')].filter(img=>img.naturalWidth>=256 && img.width>=128 && img.height>=128);
              const box=mount.getBoundingClientRect();
              if ([.005,.5,.995].every(x=>[.005,.5,.995].every(y=>covered.some(img=>{
                const tile=img.getBoundingClientRect();
                const px=box.left+x*box.width, py=box.top+y*box.height;
                return px>=tile.left && px<=tile.right && py>=tile.top && py<=tile.bottom;
              })))) finish(true);
            },150);
            signal.addEventListener('abort',abort,{once:true});
          });
          if (ready && !signal.aborted) {
            mount.classList.remove('trip-print-map-loading'); return true;
          }
          mount.remove();
          observer.disconnect();
        }
      } catch { /* Preserve the vector route and pins if the basemap fails. */ }
      if (!signal.aborted) {backdrop.replaceChildren(); frame.prepend(make('p',fallbackText,'trip-print-map-note'));}
      return false;
    };
  }

  function routePath(points,weight,dashed,stroke,dash='7 5') {
    return svg('polyline',{points:points.map(p=>p.map(v=>v.toFixed(2)).join(',')).join(' '),fill:'none',stroke,'stroke-width':weight,
      'stroke-linecap':'round','stroke-linejoin':'round',...(dashed?{'stroke-dasharray':dash}:{})});
  }

  function drawPanel(container,panel,w,h,lifecycles) {
    const {pins,parts,title}=panel, signal=renderController.signal;
    const figure=make('figure',null,w<width?'trip-print-figure trip-print-compact':'trip-print-figure');
    const frame=make('div',null,'trip-print-frame');
    frame.style.aspectRatio=`${w} / ${h}`;
    const backdrop=make('div',null,'trip-print-basemap');
    const drawing=svg('svg',{width:w,height:h,viewBox:`0 0 ${w} ${h}`,role:'img','aria-label':title});
    const caption=make('figcaption',title);
    frame.append(backdrop,drawing); figure.append(caption,frame); container.append(figure);
    const view=fit(panel,w,h);
    if (!view) { frame.prepend(make('p','Location not available.','trip-print-map-note')); return; }
    const {cx,cy,zoom}=view;
    // Raster Maps uses integer zooms. Render the matching smaller viewport at
    // the lower tile zoom, then scale it with the SVG to fill the fractional fit.
    const rasterZoom=Math.floor(zoom), magnify=2**(zoom-rasterZoom);
    const center={lat:Math.atan(Math.sinh((.5-cy/256)*2*Math.PI))*180/Math.PI,lng:cx*360/256-180};
    const locate=position=>{
      const [px,py]=mercator(position), scale=2**zoom;
      return [(px-cx)*scale+w/2,(py-cy)*scale+h/2];
    };
    for (const part of parts) {
      const [,color,arrows]=modes[part.kind] || modes.TRAIN;
      const points=part.path.map(locate), dashed=part.kind==='FLIGHT' || !!part.alternative;
      drawing.append(routePath(points,6.5,false,'#fff'),routePath(points,3.6,dashed,color));
      let traveled=0, next=24;
      if (arrows) for (let i=1;i<points.length;i++) {
        const [ax,ay]=points[i-1], [bx,by]=points[i]; const dx=bx-ax, dy=by-ay, dist=Math.hypot(dx,dy);
        while (dist && traveled+dist>=next) {
          const t=(next-traveled)/dist, xx=ax+t*dx, yy=ay+t*dy;
          drawing.append(svg('path',{d:'M -4,-3 L 3,0 L -4,3 Z',transform:`translate(${xx} ${yy}) rotate(${Math.atan2(dy,dx)*180/Math.PI})`,fill:'#fff',stroke:color,'stroke-width':1.1})); next+=44;
        }
        traveled+=dist;
      }
    }
    const used=[];
    const offsets=[[0,0]];
    for (const radius of [21,40,57,72,88]) for (let i=0;i<16;i++) offsets.push([radius*Math.cos(i*Math.PI/8),radius*Math.sin(i*Math.PI/8)]);
    for (const pin of pins) {
      const [px,py]=locate(pin.position);
      const [x,y]=offsets.map(([dx,dy])=>[px+dx,py+dy]).find(([x,y])=>x>=12 && x<=w-12 && y>=12 && y<=h-22 && used.every(([u,v])=>Math.hypot(x-u,y-v)>=21)) || [px,py];
      used.push([x,y]);
      drawing.append(svg('line',{x1:px,y1:py,x2:x,y2:y,stroke:'#664551','stroke-width':.8}));
      const dot=svg('circle',{cx:x,cy:y,r:9,fill:pin.approx?'#fff4df':'#971642',stroke:pin.approx?'#9f5925':'white','stroke-width':1.7,'data-pin':pin.number});
      const label=svg('text',{x,y:y+.2,'text-anchor':'middle','dominant-baseline':'central',fill:pin.approx?'#6c340f':'white','font-size':11,'font-weight':750});
      label.textContent=pin.number; drawing.append(dot,label);
    }
    lifecycles.push(mountGoogleBasemap({backdrop,frame,center,rasterZoom,magnify,w,h,signal,
      fallbackText:'Google Maps could not load. Pins and routes are still shown.'}));
  }

  function formatDateRanges(entries) {
    const unique=[];
    const seen=new Set();
    for (const entry of entries) {
      const key=entry.iso || entry.shortDate;
      if (!key || seen.has(key)) continue;
      seen.add(key); unique.push(entry);
    }
    if (!unique.length) return '';
    const groups=[];
    for (const item of unique) {
      const last=groups.at(-1);
      const prevIso=last?.at(-1)?.iso;
      const consecutive=prevIso && item.iso && (Date.parse(item.iso)-Date.parse(prevIso)===86400000);
      if (consecutive) last.push(item);
      else groups.push([item]);
    }
    const splitDate=s=>{
      const m=/^(\d{1,2})\s+(.+)$/.exec((s || '').trim());
      return m?{day:m[1],month:m[2]}:{day:s || '',month:''};
    };
    return groups.map((group,idx)=>{
      const a=splitDate(group[0].shortDate), b=splitDate(group.at(-1).shortDate);
      const next=groups[idx+1]?splitDate(groups[idx+1][0].shortDate):null;
      const shareNext=a.month && a.month===b.month && next?.month===a.month;
      if (group.length===1) return shareNext?a.day:group[0].shortDate;
      if (a.month && a.month===b.month) return shareNext?`${a.day}–${b.day}`:`${a.day}–${b.day} ${a.month}`;
      return `${group[0].shortDate}–${group.at(-1).shortDate}`;
    }).join(', ');
  }

  function buildOverview(days) {
    const allPins=[], allParts=[];
    for (const day of days) {
      const shortDate=day.shortDate || day.date.replace(/^[A-Za-z]+,\s*/,'').replace(/\s+\d{4}$/,'');
      for (const item of day.items) {
        if (valid(item.position)) allPins.push({...item,iso:day.iso,shortDate,dayTitle:day.title});
      }
      for (const part of day.parts) {
        if (part.path.length>1 && part.path.every(valid)) allParts.push({...part,iso:day.iso});
      }
    }
    // Group geographically connected trip regions (1800 km covers Korea + Japan) so a distant
    // intercontinental origin airport does not zoom the overview map out to continent scale.
    const comps=[], visited=new Set();
    for (let i=0;i<allPins.length;i++) {
      if (visited.has(i)) continue;
      const q=[i], comp=[]; visited.add(i);
      while (q.length) {
        const cur=q.shift(); comp.push(allPins[cur]);
        for (let j=0;j<allPins.length;j++) {
          if (!visited.has(j) && haversineKm(allPins[cur].position,allPins[j].position)<=1800) {
            visited.add(j); q.push(j);
          }
        }
      }
      comps.push(comp);
    }
    comps.sort((a,b)=>b.length-a.length);
    const mainPins=comps[0] || [];
    const excludedPins=comps.slice(1).flat();
    const inMain=pos=>mainPins.some(p=>haversineKm(p.position,pos)<=1800);
    const fitParts=allParts.filter(part=>inMain(part.path[0]) && inMain(part.path.at(-1)));
    // Cluster stops within 22 km into readable destination hubs in chronological visit order.
    const hubs=[];
    for (const pin of mainPins) {
      let best=null, bestDist=Infinity;
      for (const hub of hubs) {
        const dist=haversineKm(hub.center,pin.position);
        if (dist<22 && dist<bestDist) {best=hub; bestDist=dist;}
      }
      if (!best) {
        best={pins:[pin],center:[...pin.position],names:new Map(),dates:[]};
        hubs.push(best);
      } else {
        best.pins.push(pin);
        best.center=[
          best.pins.reduce((s,p)=>s+p.position[0],0)/best.pins.length,
          best.pins.reduce((s,p)=>s+p.position[1],0)/best.pins.length
        ];
      }
      const label=pin.hub || pin.place || pin.title;
      if (label) best.names.set(label,(best.names.get(label) || 0)+1);
      best.dates.push({iso:pin.iso,shortDate:pin.shortDate});
    }
    for (const hub of hubs) {
      hub.name=[...hub.names.entries()].sort((a,b)=>b[1]-a[1])[0]?.[0] || 'Destination';
      hub.dateText=formatDateRanges(hub.dates);
      hub.optional=hub.pins.every(p=>p.optional);
    }
    return {pins:mainPins,allParts,fitParts,hubs,excludedPins};
  }

  function drawOverviewPanel(container,overview,w,h,lifecycles) {
    const {pins,allParts,fitParts,hubs,excludedPins}=overview, signal=renderController.signal;
    const title='Full itinerary route map (zoomed overview)';
    const figure=make('figure',null,'trip-print-figure trip-print-overview-figure');
    const frame=make('div',null,'trip-print-frame');
    frame.style.aspectRatio=`${w} / ${h}`;
    const backdrop=make('div',null,'trip-print-basemap');
    const drawing=svg('svg',{width:w,height:h,viewBox:`0 0 ${w} ${h}`,role:'img','aria-label':title});
    const caption=make('figcaption',title);
    frame.append(backdrop,drawing); figure.append(caption,frame); container.append(figure);
    const view=fit({pins,parts:fitParts},w,h,34,28);
    if (!view) { frame.prepend(make('p','Location not available.','trip-print-map-note')); return; }
    const {cx,cy,zoom}=view;
    // Render one Google raster zoom level higher (~1.5x–2x pixel density) for sharper
    // city names, coastlines, and rail corridors in the full-trip overview PDF.
    const detailBoost=(zoom>=4 && zoom<=15)?1:0;
    const rasterZoom=Math.min(21,Math.floor(zoom)+detailBoost), magnify=2**(zoom-rasterZoom);
    const center={lat:Math.atan(Math.sinh((.5-cy/256)*2*Math.PI))*180/Math.PI,lng:cx*360/256-180};
    const locate=position=>{
      const [px,py]=mercator(position), scale=2**zoom;
      return [(px-cx)*scale+w/2,(py-cy)*scale+h/2];
    };
    const priority=part=>{
      if (part.alternative) return 0;
      if (part.kind==='FLIGHT') return 2;
      if (['TRAIN','AREX','KTX','SHINKANSEN'].includes(part.kind)) return 3;
      return 1;
    };
    const sortedParts=[...allParts].sort((a,b)=>priority(a)-priority(b));
    const sampledRoutePts=[];
    const enteringFlights=[];
    let majorIndex=0;
    for (const part of sortedParts) {
      const [,color,arrows]=modes[part.kind] || modes.TRAIN;
      const rawPath=part.kind==='FLIGHT' && part.path.length===2?geodesicPath(part.path[0],part.path[1],28):part.path;
      const projected=rawPath.map(locate);
      const points=simplifyScreen(projected,.75);
      const dashed=part.kind==='FLIGHT' || !!part.alternative;
      const major=priority(part)>=2;
      const halo=part.alternative?4.0:major?5.2:3.4;
      const stroke=part.alternative?2.2:major?2.8:1.9;
      drawing.append(
        routePath(points,halo,false,'#fff'),
        routePath(points,stroke,dashed,color,part.kind==='FLIGHT'?'6 5':'5 4')
      );
      let totalLen=0;
      for (let i=1;i<points.length;i++) {
        const [ax,ay]=points[i-1], [bx,by]=points[i];
        totalLen+=Math.hypot(bx-ax,by-ay);
        if (major && i%3===0 && ax>=0 && ax<=w && ay>=0 && ay<=h) sampledRoutePts.push([ax,ay]);
      }
      if (part.kind==='FLIGHT') {
        const inside=([x,y])=>x>=0 && x<=w && y>=0 && y<=h;
        if (!inside(points[0]) && inside(points.at(-1))) {
          for (let i=1;i<points.length;i++) {
            if (!inside(points[i-1]) && inside(points[i])) {
              enteringFlights.push({from:points[i-1],to:points[i],origin:excludedPins[0]?.hub || excludedPins[0]?.place || 'origin'});
              break;
            }
          }
        }
      }
      // Show directional arrows on inter-city rail & flights (skip tiny local clusters to stay clean).
      if ((arrows || part.kind==='FLIGHT') && totalLen>=20) {
        let traveled=0, next=26+(majorIndex++%2)*22;
        for (let i=1;i<points.length;i++) {
          const [ax,ay]=points[i-1], [bx,by]=points[i], dx=bx-ax, dy=by-ay, dist=Math.hypot(dx,dy);
          while (dist && traveled+dist>=next) {
            const t=(next-traveled)/dist, xx=ax+t*dx, yy=ay+t*dy;
            if (xx>6 && xx<w-6 && yy>6 && yy<h-18) {
              drawing.append(svg('path',{d:'M -3.8,-2.8 L 3,0 L -3.8,2.8 Z',
                transform:`translate(${xx.toFixed(1)} ${yy.toFixed(1)}) rotate(${(Math.atan2(dy,dx)*180/Math.PI).toFixed(1)})`,
                fill:'#fff',stroke:color,'stroke-width':1.1}));
            }
            next+=52;
          }
          traveled+=dist;
        }
      }
    }
    // Subtle stop footprint dots under hub markers.
    const dotSeen=[];
    for (const pin of pins) {
      const [px,py]=locate(pin.position);
      if (px<0 || px>w || py<0 || py>h) continue;
      if (dotSeen.some(([u,v])=>Math.hypot(px-u,py-v)<2.4)) continue;
      dotSeen.push([px,py]);
      drawing.append(svg('circle',{cx:px.toFixed(1),cy:py.toFixed(1),r:2.1,fill:pin.optional?'#c6793b':'#971642',stroke:'#fff','stroke-width':.7,opacity:.85}));
    }
    // Hub anchor dots & collision-free destination labels.
    const measureText=(text,size,boldPart,subPart)=>{
      const tmp=svg('text',{x:-9999,y:-9999,'font-size':size,'font-family':'system-ui, sans-serif'});
      if (boldPart) {
        const s1=svg('tspan',{'font-weight':750}); s1.textContent=boldPart; tmp.append(s1);
        if (subPart) {const s2=svg('tspan',{'font-weight':500}); s2.textContent=subPart; tmp.append(s2);}
      } else {
        tmp.setAttribute('font-weight','650'); tmp.textContent=text;
      }
      drawing.append(tmp);
      const len=tmp.getComputedTextLength?.() || 0;
      tmp.remove();
      return len || text.length*(size*.52);
    };
    const hubNodes=hubs.map(hub=>{
      const [px,py]=locate(hub.center);
      const subText=hub.optional?' (opt.)':hub.dateText?` · ${hub.dateText}`:'';
      const text=hub.name+subText;
      return {...hub,px,py,subText,text,rw:Math.ceil(measureText(text,9.5,hub.name,subText)+12),rh:18};
    });
    for (const hub of hubNodes) {
      drawing.append(svg('circle',{cx:hub.px.toFixed(1),cy:hub.py.toFixed(1),r:hub.optional?4.6:5.4,
        fill:hub.optional?'#fff4df':'#971642',stroke:hub.optional?'#9f5925':'#fff','stroke-width':1.8}));
    }
    const placed=[], leaders=[];
    const overlaps=(a,b,pad=4)=>!(a.x+a.w+pad<=b.x || b.x+b.w+pad<=a.x || a.y+a.h+pad<=b.y || b.y+b.h+pad<=a.y);
    const hitsCircle=(box,cx0,cy0,r)=>{
      const nx=Math.max(box.x,Math.min(cx0,box.x+box.w)), ny=Math.max(box.y,Math.min(cy0,box.y+box.h));
      return Math.hypot(cx0-nx,cy0-ny)<r;
    };
    const segHitsBox=(x1,y1,x2,y2,box,pad=2)=>{
      const minX=box.x-pad, maxX=box.x+box.w+pad, minY=box.y-pad, maxY=box.y+box.h+pad;
      for (let i=1;i<=12;i++) {
        const t=i/13, x=x1+(x2-x1)*t, y=y1+(y2-y1)*t;
        if (x>=minX && x<=maxX && y>=minY && y<=maxY) return true;
      }
      return false;
    };
    // Place crowded hubs first so tightly spaced regions (e.g. Osaka/Nara/Kyoto/KIX) fan out cleanly.
    const order=[...hubNodes].sort((a,b)=>{
      const minA=Math.min(...hubNodes.filter(o=>o!==a).map(o=>Math.hypot(o.px-a.px,o.py-a.py)),999);
      const minB=Math.min(...hubNodes.filter(o=>o!==b).map(o=>Math.hypot(o.px-b.px,o.py-b.py)),999);
      return minA-minB;
    });
    const angles=[-Math.PI/2,Math.PI/2,Math.PI,0,-3*Math.PI/4,-Math.PI/4,3*Math.PI/4,Math.PI/4,
      -5*Math.PI/8,-3*Math.PI/8,5*Math.PI/8,3*Math.PI/8,-7*Math.PI/8,-Math.PI/8,7*Math.PI/8,Math.PI/8];
    const radii=[22,34,46,60,76,94];
    for (const hub of order) {
      let best=null, bestScore=Infinity;
      for (const radius of radii) for (const angle of angles) {
        const bx=Math.max(6,Math.min(w-6-hub.rw,hub.px+Math.cos(angle)*radius-hub.rw/2));
        const by=Math.max(6,Math.min(h-24-hub.rh,hub.py+Math.sin(angle)*radius-hub.rh/2));
        const box={x:bx,y:by,w:hub.rw,h:hub.rh};
        if (placed.some(other=>overlaps(box,other,4))) continue;
        if (hubNodes.some(other=>hitsCircle(box,other.px,other.py,8))) continue;
        const ax=Math.max(box.x+4,Math.min(hub.px,box.x+box.w-4));
        const ay=Math.max(box.y+4,Math.min(hub.py,box.y+box.h-4));
        const leaderCrosses=placed.some(other=>segHitsBox(hub.px,hub.py,ax,ay,other,2)) ||
          leaders.some(l=>segHitsBox(l[0],l[1],l[2],l[3],box,2));
        const routeHits=sampledRoutePts.reduce((n,[rx,ry])=>n+(rx>=bx-2 && rx<=bx+hub.rw+2 && ry>=by-2 && ry<=by+hub.rh+2?1:0),0);
        const dist=Math.hypot(bx+hub.rw/2-hub.px,by+hub.rh/2-hub.py);
        const score=dist+routeHits*26+(leaderCrosses?240:0);
        if (score<bestScore) {bestScore=score; best=box;}
      }
      if (!best) best={x:Math.max(6,Math.min(w-6-hub.rw,hub.px-hub.rw/2)),y:Math.max(6,Math.min(h-24-hub.rh,hub.py-26)),w:hub.rw,h:hub.rh};
      placed.push(best);
      const ax=Math.max(best.x+4,Math.min(hub.px,best.x+best.w-4));
      const ay=Math.max(best.y+4,Math.min(hub.py,best.y+best.h-4));
      leaders.push([hub.px,hub.py,ax,ay]);
      drawing.append(
        svg('line',{x1:hub.px.toFixed(1),y1:hub.py.toFixed(1),x2:ax.toFixed(1),y2:ay.toFixed(1),stroke:'#fff','stroke-width':2.4}),
        svg('line',{x1:hub.px.toFixed(1),y1:hub.py.toFixed(1),x2:ax.toFixed(1),y2:ay.toFixed(1),stroke:hub.optional?'#9f5925':'#5d3545','stroke-width':1})
      );
      const group=svg('g',{});
      group.append(svg('rect',{x:best.x.toFixed(1),y:best.y.toFixed(1),width:best.w,height:best.h,rx:4,
        fill:'#ffffff',opacity:.94,stroke:hub.optional?'#9f5925':'#81294b','stroke-width':1.05}));
      const txt=svg('text',{x:(best.x+best.w/2).toFixed(1),y:(best.y+best.h/2+.3).toFixed(1),
        'text-anchor':'middle','dominant-baseline':'central','font-size':9.5,'font-family':'system-ui, sans-serif'});
      const citySpan=svg('tspan',{fill:hub.optional?'#7c4215':'#261b20','font-weight':750});
      citySpan.textContent=hub.name;
      txt.append(citySpan);
      if (hub.optional) {
        const optSpan=svg('tspan',{fill:'#7c4215','font-weight':500});
        optSpan.textContent=' (opt.)'; txt.append(optSpan);
      } else if (hub.dateText) {
        const dateSpan=svg('tspan',{fill:'#614c56','font-weight':500});
        dateSpan.textContent=` · ${hub.dateText}`; txt.append(dateSpan);
      }
      group.append(txt);
      drawing.append(group);
    }
    // Add a clean edge indicator when a long-haul flight enters the zoomed frame (e.g. CGK -> ICN).
    for (const flight of enteringFlights) {
      const labelText=`↗ From ${flight.origin}`;
      const rw=Math.ceil(measureText(labelText,8.8)+11), rh=16;
      const [fx,fy]=flight.from, [tx,ty]=flight.to;
      const tEdge=fx<0?(0-fx)/(tx-fx):fy>h?(h-fy)/(ty-fy):0;
      const entryY=fy+(ty-fy)*Math.max(0,Math.min(1,tEdge));
      const bx=8, by=Math.max(8,Math.min(h-26-rh,entryY+14));
      const box={x:bx,y:by,w:rw,h:rh};
      if (!placed.some(other=>overlaps(box,other,3))) {
        placed.push(box);
        const g=svg('g',{});
        g.append(svg('rect',{x:bx,y:by,width:rw,height:rh,rx:4,fill:'#ffffff',opacity:.92,stroke:'#466580','stroke-width':1,'stroke-dasharray':'3 2'}));
        const t=svg('text',{x:bx+rw/2,y:by+rh/2+.3,'text-anchor':'middle','dominant-baseline':'central',fill:'#2e485e','font-size':8.8,'font-weight':650,'font-family':'system-ui, sans-serif'});
        t.textContent=labelText; g.append(t); drawing.append(g);
      }
    }
    lifecycles.push(mountGoogleBasemap({backdrop,frame,center,rasterZoom,magnify,w,h,signal,
      fallbackText:'Google Maps could not load. Routes and destinations are still shown.'}));
  }

  function renderLegend(container,parts,extraNotes=[]) {
    const legend=make('div',null,'trip-print-legend'); legend.append(make('strong','Legend:'));
    for (const kind of new Set(parts.map(part=>part.kind))) {
      const [label,color,arrow]=modes[kind] || modes.TRAIN;
      const item=make('span',label+(arrow?' →':'')); const line=make('i',null,kind==='FLIGHT'?'dashed':''); line.style.color=color; item.prepend(line); legend.append(item);
    }
    legend.append(make('span','◉ Approximate / area pin'));
    if (parts.some(part=>part.alternative)) legend.append(make('span','– – Alternative route'));
    if (parts.some(part=>part.kind==='FLIGHT')) legend.append(make('span','Flight lines are schematic, not actual flight paths.'));
    if (parts.some(part=>part.source?.includes('mlit.go.jp'))) legend.append(make('span','Rail geometry: MLIT N02.'));
    if (parts.some(part=>part.source?.includes('openstreetmap.org'))) legend.append(make('span','Other route data: © OpenStreetMap contributors.'));
    for (const note of extraNotes) if (note) legend.append(make('span',note));
    container.append(legend);
  }

  function panels(day) {
    const pins=day.items.filter(item=>valid(item.position));
    const parts=day.parts.filter(part=>part.path.length>1 && part.path.every(valid)).sort((a,b)=>a.from-b.from || a.to-b.to);
    if (!day.areas?.length) return [{title:'Itinerary map',pins,parts}];
    const groups=[], byNumber=new Map(), transfers=new Map();
    let previousArea, group;
    for (const pin of pins) {
      const area=day.areas.find(([,lo,hi,extra=[]])=>(pin.number>=lo && pin.number<=hi) || extra.includes(pin.number));
      if (!group || previousArea!==area) {
        group={title:area?.[0] || 'Itinerary map',pins:[],parts:[],order:pin.number};
        groups.push(group);
      }
      group.pins.push(pin); byNumber.set(pin.number,{pin,group}); previousArea=area;
    }
    for (const part of parts) {
      const from=byNumber.get(part.from), to=byNumber.get(part.to);
      if (from && to && from.group===to.group && !part.transfer) {from.group.parts.push(part); continue;}
      const key=`${part.from}:${part.to}`;
      if (!transfers.has(key)) {
        const label=day.transferTitles?.[key] || (from && to && from.group.title!==to.group.title?`${from.group.title} → ${to.group.title}`:`Transfer #${part.from} → #${part.to}`);
        transfers.set(key,{title:label,pins:[from?.pin,to?.pin].filter(Boolean),parts:[],order:part.from+.5,transfer:true});
      }
      transfers.get(key).parts.push(part);
    }
    return [...groups,...transfers.values()].sort((a,b)=>a.order-b.order);
  }

  function renderMaps(day,section,lifecycles) {
    const ordered=panels(day);
    const grid=make('div',null,'trip-print-grid');
    const drawLocal=(panel,w,h)=>drawPanel(grid,panel,w,h,lifecycles);
    for (const panel of ordered) {
      const compact=ordered.length>1 && panel.pins.length===1 && !panel.parts.length;
      const w=compact?(width-gap)/2:width;
      drawLocal(panel,w,compact?213:panelHeight(panel,w,panel.transfer?330:352));
    }
    section.append(grid);
    renderLegend(section,day.parts);
  }

  function renderOverview(days,lifecycles) {
    const overview=buildOverview(days);
    const section=make('section',null,'trip-print-overview');
    const heading=make('div',null,'trip-print-heading');
    const mainTitle=tripTitle || document.querySelector('h1')?.textContent || 'Full Trip Itinerary';
    const firstDate=days[0]?.shortDate || days[0]?.date || '';
    const lastDate=days.at(-1)?.shortDate || days.at(-1)?.date || '';
    const totalStops=days.reduce((sum,d)=>sum+d.items.length,0);
    const spanText=firstDate && lastDate && firstDate!==lastDate?`${firstDate} – ${lastDate}`:firstDate;
    heading.append(
      make('h1',mainTitle),
      make('p',`${spanText ? `${spanText} · ` : ''}${days.length} days · ${totalStops} itinerary items`,'trip-print-title')
    );
    section.append(heading);
    paper.append(section);
    drawOverviewPanel(section,overview,width,384,lifecycles);
    const extraNotes=[];
    if (overview.excludedPins.length) {
      const origins=[...new Set(overview.excludedPins.map(p=>p.hub || p.place).filter(Boolean))].join(', ');
      if (origins) extraNotes.push(`Zoomed to main trip destinations (flight from ${origins} enters from edge).`);
    }
    renderLegend(section,overview.allParts,extraNotes);
  }

  function renderDay(day,lifecycles,withMaps) {
    const section=make('section',null,'trip-print-day');
    const heading=make('div',null,'trip-print-heading');
    heading.append(make('h1',day.date),make('p',day.title,'trip-print-title'));
    section.append(heading);
    if (withMaps) renderMaps(day,section,lifecycles);
    if (day.note) section.append(make('p',day.note,'trip-print-note'));
    if (day.budget) section.append(make('p',`Budget: ${day.budget}`,'trip-print-note'));
    section.append(make('h2','Timeline'));
    const timeline=make('ol',null,'trip-print-timeline');
    for (const item of day.items) {
      const row=make('li');
      row.append(make('b',String(item.number),'trip-print-number'),make('time',item.time || '—'));
      const text=make('div'); text.append(make('strong',item.title));
      if (item.details) text.append(make('p',item.details));
      row.append(text); timeline.append(row);
    }
    section.append(timeline);
    paper.append(section);
  }

  async function prepare() {
    reset(); const id=generation; save.disabled=true;
    renderController=new AbortController();
    const layout=choice.value;
    const isOverview=layout==='overview';
    const withMaps=format.value!=='text';
    dialog.dataset.layout=layout;
    dialog.dataset.format=format.value;
    status.textContent=withMaps?(isOverview?'Preparing overview map and full itinerary…':'Preparing itinerary and maps…'):'Preparing timeline…';
    try {
      const days=await readDays(layout==='day'?current:null,withMaps);
      if (id!==generation) return;
      const queue=[];
      if (isOverview) {
        if (withMaps) renderOverview(days,queue);
        days.forEach(day=>renderDay(day,queue,false));
      } else {
        days.forEach(day=>renderDay(day,queue,withMaps));
      }
      let gaps=0, completed=0; const total=queue.length;
      await Promise.all(Array.from({length:Math.min(3,queue.length)},async()=>{
        while (queue.length && id===generation) {
          if (!await queue.shift()()) gaps++;
          if (id===generation) status.textContent=`Preparing maps ${++completed}/${total}…`;
        }
      }));
      if (id!==generation) return;
      status.textContent=gaps?`Ready to print. Google Maps could not load in ${gaps} panel(s). Routes and pins will still print.`:'Ready. Choose “Save as PDF” in the print dialog.';
      save.disabled=false;
    } catch (error) {
      if (id===generation) status.textContent=`PDF not ready: ${error.message}`;
    }
  }
  trigger.onclick=()=>{
    if (dialog.open) return;
    current=trigger.dataset.day; dialog.showModal(); document.body.classList.add('showing-itinerary-print');
    choice.focus(); void prepare();
  };
  close.onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{reset(); document.body.classList.remove('showing-itinerary-print'); trigger.focus();});
  choice.onchange=()=>{
    if (choice.value==='overview' && format.value==='text') format.value='color';
    void prepare();
  };
  format.onchange=()=>{
    if (format.value==='text' || dialog.dataset.format==='text') void prepare();
    else dialog.dataset.format=format.value;
  };
  save.onclick=()=>{
    document.body.classList.add('printing-itinerary');
    try {window.print();} finally {document.body.classList.remove('printing-itinerary');}
  };
};
