'use strict';

// Shared with itin-korsel. Print uses the exact geometry supplied by each app.
window.installItineraryPrint = ({readDays}) => {
  const trigger=document.getElementById('open-print');
  const make=(tag,text,cls)=>{
    const node=document.createElement(tag);
    if (text) node.textContent=text;
    if (cls) node.className=cls;
    return node;
  };
  const dialog=make('dialog',null,'trip-print');
  const toolbar=make('div',null,'trip-print-toolbar');
  const paper=make('div',null,'trip-print-paper');
  const choice=make('select'); choice.setAttribute('aria-label','Cakupan PDF');
  for (const [value,label] of [['all','Semua tanggal'],['day','Tanggal aktif']]) choice.add(new Option(label,value));
  const save=make('button','Cetak / Simpan PDF'), close=make('button','Tutup');
  const status=make('span'); status.setAttribute('role','status');
  toolbar.append(choice,save,close,status); dialog.append(toolbar,paper); document.body.append(dialog);
  const width=690, gap=10;
  const modes={WALKING:['Jalan kaki','#087d31'],TRAIN:['Kereta','#003bd6',1],SUBWAY:['Subway','#a10048',1],
    TRAM:['Trem','#2654ad',1],KTX:['KTX','#7900ad',1],SHINKANSEN:['Shinkansen','#7900ad',1],
    AREX:['AREX','#007b8c',1],BUS:['Bus','#a54500'],TAXI:['Taksi','#805218'],FLIGHT:['Pesawat (skema)','#466580']};
  const svg=(tag,attrs)=>{
    const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,value);
    return node;
  };
  let generation=0, current, mapLibrary;
  const reset=()=>{generation++; paper.replaceChildren();};
  const mercator=([lat,lng])=>[(lng+180)*256/360,(.5-Math.asinh(Math.tan(lat*Math.PI/180))/(2*Math.PI))*256];
  const valid=p=>p?.length===2 && p.every(Number.isFinite);
  const loadMapLibrary=()=>mapLibrary ||= new Promise(resolve=>{
    const script=make('script'); script.src='https://cdn.jsdelivr.net/npm/maplibre-gl@5.15.0/dist/maplibre-gl.js';
    const timer=setTimeout(()=>resolve(null),8000);
    const finish=library=>{clearTimeout(timer); resolve(library);};
    script.onload=()=>finish(window.maplibregl); script.onerror=()=>finish(null); document.head.append(script);
  });

  function drawPanel(container,panel,w,h,lifecycles) {
    const {pins,parts,title}=panel, renderId=generation;
    const figure=make('figure',null,'trip-print-figure');
    const frame=make('div',null,'trip-print-frame');
    frame.style.width=`${w}px`; frame.style.height=`${h}px`;
    const backdrop=make('div',null,'trip-print-basemap');
    const drawing=svg('svg',{width:w,height:h,viewBox:`0 0 ${w} ${h}`,role:'img','aria-label':title});
    const caption=make('figcaption',title);
    frame.append(backdrop,drawing); figure.append(caption,frame); container.append(figure);
    const projected=[...pins.map(pin=>pin.position),...parts.flatMap(part=>part.path)].map(mercator);
    if (!projected.length) { frame.prepend(make('p','Lokasi belum tersedia.','trip-print-map-note')); return; }
    const x=projected.map(p=>p[0]), y=projected.map(p=>p[1]);
    const left=Math.min(...x), right=Math.max(...x), top=Math.min(...y), bottom=Math.max(...y);
    const cx=(left+right)/2, cy=(top+bottom)/2;
    const zoom=Math.max(1,Math.min(15,Math.floor(Math.log2(Math.min((w-64)/Math.max(right-left,1e-9),(h-64)/Math.max(bottom-top,1e-9))))));
    const center={lat:Math.atan(Math.sinh((.5-cy/256)*2*Math.PI))*180/Math.PI,lng:cx*360/256-180};
    const locate=position=>{
      const [px,py]=mercator(position), scale=2**zoom;
      return [(px-cx)*scale+w/2,(py-cy)*scale+h/2];
    };
    function routePath(points,weight,dashed,stroke) {
      return svg('polyline',{points:points.map(p=>p.map(v=>v.toFixed(2)).join(',')).join(' '),fill:'none',stroke,'stroke-width':weight,
        'stroke-linecap':'round','stroke-linejoin':'round',...(dashed?{'stroke-dasharray':'5 4'}:{})});
    }
    for (const part of parts) {
      const [,color,arrows]=modes[part.kind] || modes.TRAIN;
      const points=part.path.map(locate), dashed=part.kind==='FLIGHT' || !!part.alternative;
      drawing.append(routePath(points,5,false,'#fff'),routePath(points,2.7,dashed,color));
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
      const [x,y]=offsets.map(([dx,dy])=>[px+dx,py+dy]).find(([x,y])=>x>=10 && x<=w-10 && y>=10 && y<=h-19 && used.every(([u,v])=>Math.hypot(x-u,y-v)>=17)) || [px,py];
      used.push([x,y]);
      drawing.append(svg('line',{x1:px,y1:py,x2:x,y2:y,stroke:'#664551','stroke-width':.8}));
      const dot=svg('circle',{cx:x,cy:y,r:7.3,fill:pin.approx?'#fff4df':'#971642',stroke:pin.approx?'#9f5925':'white','stroke-width':1.2,'data-pin':pin.number});
      const label=svg('text',{x,y:y+.2,'text-anchor':'middle','dominant-baseline':'central',fill:pin.approx?'#6c340f':'white','font-size':9,'font-weight':750});
      label.textContent=pin.number; drawing.append(dot,label);
    }
    const credit=make('small','OpenFreeMap · © OpenMapTiles · © OpenStreetMap contributors','trip-print-credit'); frame.append(credit);
    lifecycles.push(async()=>{
      let map;
      try {
        const library=await loadMapLibrary();
        if (renderId!==generation) return false;
        if (library) {
          // MapLibre uses 512px world tiles; our SVG uses a 256px world at zoom 0.
          map=new library.Map({container:backdrop,style:'https://tiles.openfreemap.org/styles/positron',
            center:[center.lng,center.lat],zoom:zoom-1,interactive:false,attributionControl:false,
            canvasContextAttributes:{preserveDrawingBuffer:true}});
          const ready=await new Promise(resolve=>{
            const timer=setTimeout(()=>resolve(map.isStyleLoaded() && map.areTilesLoaded()),10000);
            map.once('idle',()=>{clearTimeout(timer);resolve(true);});
          });
          if (ready && renderId===generation) {
            const image=make('img'); image.alt='Peta dasar'; image.src=map.getCanvas().toDataURL('image/png');
            map.remove(); map=null;
            backdrop.replaceChildren(image); await image.decode(); return true;
          }
        }
      } catch { /* Preserve the vector route and pins if the basemap fails. */ }
      finally {map?.remove();}
      if (renderId===generation) frame.prepend(make('p','Peta dasar tidak tersedia · pin dan lintasan tetap ditampilkan.','trip-print-map-note'));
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

  function renderDay(day,lifecycles) {
    const section=make('section',null,'trip-print-day');
    section.append(make('h1',day.date),make('p',day.title,'trip-print-title'));
    const {overview,local}=panels(day);
    if (overview) drawPanel(section,overview,width,114,lifecycles);
    const grid=make('div',null,'trip-print-grid');
    const cols=Math.min(3,Math.max(1,local.length)); grid.style.gridTemplateColumns=`repeat(${cols}, minmax(0,1fr))`;
    local.forEach(panel=>drawPanel(grid,panel,Math.floor((width-gap*(cols-1))/cols),overview?(cols===3?152:188):265,lifecycles));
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
    if (day.items.length>7) {
      const columns=make('div',null,'trip-print-columns');
      const second=make('ol',null,'trip-print-timeline');
      second.start=Math.ceil(day.items.length/2)+1;
      second.append(...[...timeline.children].slice(second.start-1));
      columns.append(timeline,second); section.append(columns);
    } else section.append(timeline);
    paper.append(section);
  }

  async function prepare() {
    reset(); const id=generation; save.disabled=true;
    status.textContent='Menyiapkan itinerary dan peta…';
    try {
      const days=await readDays(choice.value==='day'?current:null);
      if (id!==generation) return;
      const queue=[]; days.forEach(day=>renderDay(day,queue));
      let gaps=0;
      await Promise.all(Array.from({length:Math.min(3,queue.length)},async()=>{
        while (queue.length && id===generation) if (!await queue.shift()()) gaps++;
      }));
      if (id!==generation) return;
      status.textContent=gaps?`Siap dicetak · ${gaps} panel tanpa peta dasar.`:'Siap. Pilih “Save as PDF” di dialog cetak.';
      save.disabled=false;
    } catch (error) {
      if (id===generation) status.textContent=`PDF belum siap: ${error.message}`;
    }
  }
  trigger.onclick=()=>{
    current=trigger.dataset.day; dialog.show(); document.body.classList.add('showing-itinerary-print');
    choice.focus(); void prepare();
  };
  close.onclick=()=>dialog.close();
  dialog.addEventListener('keydown',event=>{if (event.key==='Escape') dialog.close();});
  dialog.addEventListener('close',()=>{reset(); document.body.classList.remove('showing-itinerary-print'); trigger.focus();});
  choice.onchange=prepare;
  save.onclick=()=>{
    document.body.classList.add('printing-itinerary');
    try {window.print();} finally {document.body.classList.remove('printing-itinerary');}
  };
};
