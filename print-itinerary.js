'use strict';

// Shared by both itinerary sites. Print uses the exact geometry supplied by each app.
window.installItineraryPrint = ({readDays}) => {
  const trigger=document.getElementById('open-print');
  const make=(tag,text,cls)=>{
    const node=document.createElement(tag);
    if (text) node.textContent=text;
    if (cls) node.className=cls;
    return node;
  };
  const dialog=make('dialog',null,'trip-print');
  dialog.setAttribute('aria-label','Pratinjau cetak itinerary');
  const toolbar=make('div',null,'trip-print-toolbar');
  const scroll=make('div',null,'trip-print-scroll');
  scroll.tabIndex=0; scroll.setAttribute('role','region'); scroll.setAttribute('aria-label','Isi pratinjau PDF');
  const paper=make('div',null,'trip-print-paper');
  const choice=make('select'); choice.setAttribute('aria-label','Tanggal yang dicetak');
  for (const [value,label] of [['all','Semua tanggal'],['day','Tanggal aktif']]) choice.add(new Option(label,value));
  const format=make('select'); format.setAttribute('aria-label','Format cetak');
  for (const [value,label] of [['color','Timeline + peta berwarna'],['mono','Timeline + peta hitam putih'],['text','Timeline saja']]) format.add(new Option(label,value));
  const save=make('button','Cetak / Simpan PDF'), close=make('button','Tutup');
  const status=make('span'); status.setAttribute('role','status');
  toolbar.append(choice,format,save,close,status); scroll.append(paper); dialog.append(toolbar,scroll); document.body.append(dialog);
  const width=690, gap=12;
  const modes={WALKING:['Jalan kaki','#087d31'],TRAIN:['Kereta','#003bd6',1],SUBWAY:['Subway','#a10048',1],
    TRAM:['Trem','#2654ad',1],KTX:['KTX','#7900ad',1],SHINKANSEN:['Shinkansen','#7900ad',1],
    AREX:['AREX','#007b8c',1],BUS:['Bus','#a54500'],TAXI:['Taksi','#805218'],FLIGHT:['Pesawat (skema)','#466580']};
  const svg=(tag,attrs)=>{
    const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,value);
    return node;
  };
  let generation=0, current, mapLibrary, mapStyle, renderController;
  const reset=()=>{generation++; renderController?.abort(); paper.replaceChildren(); scroll.scrollTop=0;};
  const mercator=([lat,lng])=>[(lng+180)*256/360,(.5-Math.asinh(Math.tan(lat*Math.PI/180))/(2*Math.PI))*256];
  const valid=p=>p?.length===2 && p.every(Number.isFinite);
  const fit=({pins,parts},w,h)=>{
    let left=Infinity, right=-Infinity, top=Infinity, bottom=-Infinity;
    for (const path of [pins.map(pin=>pin.position),...parts.map(part=>part.path)]) for (const position of path) {
      const [x,y]=mercator(position);
      left=Math.min(left,x); right=Math.max(right,x); top=Math.min(top,y); bottom=Math.max(bottom,y);
    }
    if (!Number.isFinite(left)) return null;
    const cx=(left+right)/2, cy=(top+bottom)/2;
    const zoom=Math.max(0,Math.min(left===right && top===bottom?17:18,
      Math.log2(Math.min((w-52)/Math.max(right-left,1e-9),(h-52)/Math.max(bottom-top,1e-9)))));
    return {cx,cy,zoom};
  };
  const loadMapLibrary=()=>mapLibrary ||= new Promise(resolve=>{
    const script=make('script'); script.src='https://cdn.jsdelivr.net/npm/maplibre-gl@5.15.0/dist/maplibre-gl.js';
    const timer=setTimeout(()=>resolve(null),8000);
    const finish=library=>{clearTimeout(timer); resolve(library);};
    script.onload=()=>finish(window.maplibregl); script.onerror=()=>finish(null); document.head.append(script);
  });
  const loadMapStyle=()=>mapStyle ||= fetch('https://tiles.openfreemap.org/styles/bright',{signal:AbortSignal.timeout(15000)})
    .then(response=>{if (!response.ok) throw new Error(`Peta dasar: ${response.status}`); return response.json();})
    .then(style=>{
      // Keep road/place labels; skip decorative icons and their sprite request.
      delete style.sprite;
      for (const layer of style.layers) if (layer.type==='symbol') delete layer.layout?.['icon-image'];
      return style;
    }).catch(()=>{mapStyle=null; return null;});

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
    if (!view) { frame.prepend(make('p','Lokasi belum tersedia.','trip-print-map-note')); return; }
    const {cx,cy,zoom}=view;
    const center={lat:Math.atan(Math.sinh((.5-cy/256)*2*Math.PI))*180/Math.PI,lng:cx*360/256-180};
    const locate=position=>{
      const [px,py]=mercator(position), scale=2**zoom;
      return [(px-cx)*scale+w/2,(py-cy)*scale+h/2];
    };
    function routePath(points,weight,dashed,stroke) {
      return svg('polyline',{points:points.map(p=>p.map(v=>v.toFixed(2)).join(',')).join(' '),fill:'none',stroke,'stroke-width':weight,
        'stroke-linecap':'round','stroke-linejoin':'round',...(dashed?{'stroke-dasharray':'7 5'}:{})});
    }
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
    const credit=make('small','OpenFreeMap · © OpenMapTiles · © OpenStreetMap contributors','trip-print-credit'); frame.append(credit);
    lifecycles.push(async()=>{
      let map;
      try {
        const [library,style]=await Promise.all([loadMapLibrary(),loadMapStyle()]);
        if (signal.aborted) return false;
        if (library && style) {
          const mount=make('div',null,'trip-print-map-mount');
          mount.style.width=`${w}px`; mount.style.height=`${h}px`; backdrop.append(mount);
          // MapLibre uses 512px world tiles; our SVG uses a 256px world at zoom 0.
          map=new library.Map({container:mount,style:structuredClone(style),
            center:[center.lng,center.lat],zoom:zoom-1,minZoom:-1,pixelRatio:2,renderWorldCopies:false,
            interactive:false,attributionControl:false,fadeDuration:0,
            canvasContextAttributes:{preserveDrawingBuffer:true}});
          const ready=await new Promise(resolve=>{
            const abort=()=>finish(false);
            const finish=ready=>{clearTimeout(timer); signal.removeEventListener('abort',abort); resolve(ready);};
            const timer=setTimeout(()=>finish(map.isStyleLoaded() && map.areTilesLoaded()),20000);
            signal.addEventListener('abort',abort,{once:true});
            map.once('idle',()=>finish(true));
          });
          if (ready && !signal.aborted) {
            const image=make('img'); image.alt='Peta dasar'; image.src=map.getCanvas().toDataURL('image/png');
            map.remove(); map=null;
            backdrop.replaceChildren(image); await image.decode(); return true;
          }
        }
      } catch { /* Preserve the vector route and pins if the basemap fails. */ }
      finally {map?.remove();}
      if (!signal.aborted) {backdrop.replaceChildren(); frame.prepend(make('p','Peta dasar tidak tersedia · pin dan lintasan tetap ditampilkan.','trip-print-map-note'));}
      return false;
    });
  }

  function panels(day) {
    const pins=day.items.filter(item=>valid(item.position));
    const parts=day.parts.filter(part=>part.path.length>1 && part.path.every(valid));
    if (!day.areas?.length) return {local:[{title:'Peta itinerary',pins,parts}]};
    const groups=day.areas.map(([title,lo,hi,extra=[]])=>({title,pins:pins.filter(pin=>(pin.number>=lo && pin.number<=hi) || extra.includes(pin.number)),parts:[]}));
    const overview={title:day.overview || 'Perpindahan antarwilayah',pins:[],parts:[]};
    const overviewIds=new Set(day.transferPins || []);
    for (const part of parts) {
      const group=groups.find(g=>g.pins.some(p=>p.number===part.from) && g.pins.some(p=>p.number===part.to));
      if (group && !part.transfer) group.parts.push(part);
      else {overview.parts.push(part); overviewIds.add(part.from);overviewIds.add(part.to);}
    }
    overview.pins=pins.filter(p=>overviewIds.has(p.number));
    return {overview,local:groups.filter(g=>g.pins.length)};
  }

  // Keep the entire route on the main panel. Add a closer view of consecutive
  // stops when their actual geometry fits at neighborhood scale.
  function details(panel,w,h) {
    const minZoom=13;
    const view=fit(panel,w,h);
    if (!view || view.zoom>=minZoom) return [];
    const {title,pins,parts}=panel, results=[];
    const panelFor=stops=>{
      const ids=new Set(stops.map(pin=>pin.number));
      return {title:`${title} · detail #${stops[0].number}–${stops.at(-1).number}`,pins:stops,
        parts:parts.filter(part=>ids.has(part.from) && ids.has(part.to))};
    };
    for (let start=0;start<pins.length-1;) {
      let end=start+1, detail;
      for (;end<pins.length;end++) {
        if (pins[end].number!==pins[end-1].number+1) break;
        const candidate=panelFor(pins.slice(start,end+1));
        if (fit(candidate,w,h).zoom<minZoom) break;
        if (candidate.parts.length) detail=candidate;
      }
      if (detail) results.push(detail);
      start=Math.max(start+1,end-1);
    }
    return results;
  }

  function renderMaps(day,section,lifecycles) {
    const {overview,local}=panels(day);
    if (overview && (overview.pins.length || overview.parts.length)) drawPanel(section,overview,width,300,lifecycles);
    const grid=make('div',null,'trip-print-grid');
    const drawLocal=(panel,w,h)=>drawPanel(grid,panel,w,h,lifecycles);
    for (const panel of local) {
      const compact=local.length>1 && panel.pins.length===1 && !panel.parts.length;
      drawLocal(panel,compact?(width-gap)/2:width,compact?213:352);
      for (const detail of details(panel,width,280)) drawLocal(detail,width,280);
    }
    section.append(grid);
    const legend=make('div',null,'trip-print-legend'); legend.append(make('strong','Legenda:'));
    for (const kind of new Set(day.parts.map(part=>part.kind))) {
      const [label,color,arrow]=modes[kind] || modes.TRAIN;
      const item=make('span',label+(arrow?' →':'')); const line=make('i',null,kind==='FLIGHT'?'dashed':''); line.style.color=color; item.prepend(line); legend.append(item);
    }
    legend.append(make('span','◉ Pin perkiraan / area'));
    if (day.parts.some(part=>part.alternative)) legend.append(make('span','– – Rute alternatif'));
    if (day.parts.some(part=>part.kind==='FLIGHT')) legend.append(make('span','Skema pesawat bukan lintasan aktual.'));
    section.append(legend);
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
    const withMaps=format.value!=='text';
    dialog.dataset.format=format.value;
    status.textContent=withMaps?'Menyiapkan itinerary dan peta…':'Menyiapkan timeline…';
    try {
      const days=await readDays(choice.value==='day'?current:null,withMaps);
      if (id!==generation) return;
      const queue=[]; days.forEach(day=>renderDay(day,queue,withMaps));
      let gaps=0, completed=0; const total=queue.length;
      await Promise.all(Array.from({length:Math.min(3,queue.length)},async()=>{
        while (queue.length && id===generation) {
          if (!await queue.shift()()) gaps++;
          if (id===generation) status.textContent=`Menyiapkan peta ${++completed}/${total}…`;
        }
      }));
      if (id!==generation) return;
      status.textContent=gaps?`Siap dicetak · ${gaps} panel tanpa peta dasar.`:'Siap. Pilih “Save as PDF” di dialog cetak.';
      save.disabled=false;
    } catch (error) {
      if (id===generation) status.textContent=`PDF belum siap: ${error.message}`;
    }
  }
  trigger.onclick=()=>{
    if (dialog.open) return;
    current=trigger.dataset.day; dialog.showModal(); document.body.classList.add('showing-itinerary-print');
    choice.focus(); void prepare();
  };
  close.onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{reset(); document.body.classList.remove('showing-itinerary-print'); trigger.focus();});
  choice.onchange=prepare;
  format.onchange=()=>{
    if (format.value==='text' || dialog.dataset.format==='text') void prepare();
    else dialog.dataset.format=format.value;
  };
  save.onclick=()=>{
    document.body.classList.add('printing-itinerary');
    try {window.print();} finally {document.body.classList.remove('printing-itinerary');}
  };
};
