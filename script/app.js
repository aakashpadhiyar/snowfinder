const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');

// ---------- fast fetch: in-flight dedupe + TTL memory cache (+ one persistent slot for the big archive)
const mem=new Map();
const fx=(u,ttl=6e5,keep)=>{
  const c=mem.get(u); if(c&&Date.now()-c.t<ttl)return c.p;
  if(keep)try{const k=JSON.parse(localStorage['c:'+keep]);if(k.u==u&&Date.now()-k.t<ttl){const p=Promise.resolve(k.d);mem.set(u,{t:k.t,p});return p}}catch{}
  const p=fetch(u).then(r=>{if(!r.ok)throw Error(r.status);return r.json()})
    .then(d=>{if(keep)try{localStorage['c:'+keep]=JSON.stringify({u,t:Date.now(),d})}catch{}return d});
  mem.set(u,{t:Date.now(),p}); p.catch(()=>mem.delete(u)); return p};

// ---------- constants
const M={ecmwf_ifs025:'ECMWF',gfs_seamless:'NOAA',icon_seamless:'DWD',gem_seamless:'ECCC',meteofrance_seamless:'MF',ukmo_seamless:'UKMO',jma_seamless:'JMA'}, ks=Object.keys(M);
const CITIES=[['Manali',32.24,77.19,'IN'],['Gulmarg',34.05,74.38,'IN'],['Auli',30.53,79.57,'IN'],['Sapporo',43.06,141.35,'JP'],['Buffalo',42.89,-78.88,'US']];
const SNOWCODES=[71,73,75,77,85,86];
const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const EU='DE FR IT AT ES PL SE FI NO CH CZ SK SI HR RO BG GR PT IE NL BE DK HU IS'.split(' ');
const GOV={IN:[['IMD – India Meteorological Dept','https://mausam.imd.gov.in'],['NDMA SACHET alerts','https://sachet.ndma.gov.in']],
  US:[['NWS','https://www.weather.gov'],['NOHRSC snow analysis','https://www.nohrsc.noaa.gov/interactive/html/map.html']],
  CA:[['Environment Canada','https://weather.gc.ca']],GB:[['Met Office warnings','https://www.metoffice.gov.uk/weather/warnings-and-advice']],
  JP:[['JMA','https://www.jma.go.jp/jma/indexe.html']],NO:[['Varsom / MET Norway','https://www.varsom.no']],CH:[['SLF avalanche bulletin','https://www.slf.ch']]};
const SRC=[['live','Open-Meteo'],['models','7 models'],['ens','Ensemble'],['arch','ERA5 10 yr'],['met','MET Norway'],['nwsA','NWS alerts'],['nws','NWS fcst/obs'],['ec','Env. Canada'],['news','GDELT'],['reddit','Reddit']];

// ---------- helpers
const med=a=>{a=a.filter(x=>x!=null).sort((x,y)=>x-y);return a.length?(a[a.length-1>>1]+a[a.length>>1])/2:null};
const f1=x=>x==null?'–':x<.05?'0':x.toFixed(1);
const cm=x=>x==null?'–':`${f1(x)} cm <small>(${(x/2.54).toFixed(1)}″)</small>`;
const WX=c=>c==0?['☀️','Clear']:c<=2?['🌤️',c==1?'Mostly clear':'Partly cloudy']:c==3?['☁️','Overcast']:c<=48?['🌫️','Fog']:c<=57?['🌦️','Drizzle']:c<=65?['🌧️','Rain']:c<=67?['🌧️','Freezing rain']:c==75||c==86?['❄️','Heavy snow']:c<=77?['🌨️','Snow']:c<=82?['🌦️','Showers']:c<=86?['🌨️','Snow showers']:['⛈️','Thunderstorm'];
const hh=t=>{const h=+t.slice(11,13);return`${h%12||12} ${h<12?'AM':'PM'}`};
const dl=t=>new Date(t+'T12:00').toLocaleDateString('en-GB',{day:'numeric',month:'short',weekday:'short'});
const until=x=>{const d=new Date(x);return isNaN(d)?(x||'?'):d.toLocaleString()};
const go=f=>document.startViewTransition?document.startViewTransition(f):f(); // View Transitions API
const heat=p=>p==null?'<td>–':`<td style="background:linear-gradient(90deg,#8fd0ff77 ${p*100}%,transparent 0)">${Math.round(p*100)}%`;
let S={st:{},try:new Set(),D:[],past:[],fut:[],haz:[],alerts:[],nAlerts:0}, ui={tab:new URLSearchParams(location.search).get('tab')||'sum',span:7}, POP=[], results=[], loadId=0;

// ---------- model logic
function days(fc){const d=fc.daily;return d.time.map((t,i)=>{
  const g=p=>ks.map(k=>d[p+k]?.[i]??null), v=g('snowfall_sum_');
  return{t,v,c:med(v),gust:med(g('wind_gusts_10m_max_')),tmin:med(g('temperature_2m_min_'))}})}
function agree(d){
  const v=d.v.filter(x=>x!=null); if(!v.length)return'–';
  const wet=v.filter(x=>x>=.5).length/v.length; if(!wet)return'<span class=hi>no snow</span>';
  const r=(Math.max(...v)-Math.min(...v))/Math.max(d.c,1);
  return wet==1&&r<=.5?'<span class=hi>high</span>':(wet<1&&wet<=.5)||r>1.5?'<span class=lo>low</span>':'<span class=me>medium</span>'}
// ensemble: per-day probability that snowfall >= 1 cm / 10 cm across ~80 forecast runs
function ensDays(e){const H=e.hourly,tm=H.time,sums={};
  for(const k of Object.keys(H))if(k.startsWith('snowfall')){const a=H[k];
    for(let i=0;i<a.length;i++){const o=sums[tm[i].slice(0,10)]||(sums[tm[i].slice(0,10)]={});o[k]=(o[k]||0)+(a[i]||0)}}
  return Object.fromEntries(Object.entries(sums).map(([d,o])=>{const v=Object.values(o).sort((a,b)=>a-b),n=v.length,q=p=>v[Math.min(n-1,Math.floor(p*n))];
    return[d,{n,p1:v.filter(x=>x>=1).length/n,p10:v.filter(x=>x>=10).length/n,lo:q(.1),hi:q(.9)}]}))}
// MET Norway: estimated daily snow from 6-hour symbol + precip (1 mm water ≈ 1 cm snow)
function metDays(m,off){const o={};
  for(const e of m.properties.timeseries){const b=e.data.next_6_hours,t=new Date(e.time);if(!b||t.getUTCHours()%6)continue;
    const d=new Date(+t+off*1e3).toISOString().slice(0,10),sym=b.summary.symbol_code;
    o[d]=(o[d]||0)+(/snow/.test(sym)?b.details.precipitation_amount||0:0)}
  return o}
// 10-year ERA5 climate: share of days with >=1 cm per calendar day, monthly average, season totals
function climo(v){const a=v.daily,by={},mon=Array(12).fill(0),dn=Array(12).fill(0),T={};
  a.time.forEach((t,i)=>{const x=a.snowfall_sum[i]||0,m=+t.slice(5,7),yy=+t.slice(0,4);
    (by[t.slice(5)]||(by[t.slice(5)]=[])).push(x);mon[m-1]+=x;dn[m-1]++;
    const k=S.south?yy:(m>=10?yy:yy-1);T[k]=(T[k]||0)+x});
  return{by,T,mon:mon.map((x,i)=>dn[i]?x/dn[i]*30.4:0)}}
function climChance(t){if(!S.clim)return null;const m=+t.slice(5,7),d=+t.slice(8,10);let n=0,k=0;
  for(let o=-3;o<=3;o++)for(const v of S.clim.by[new Date(Date.UTC(2001,m-1,d+o)).toISOString().slice(5,10)]||[]){n++;if(v>=1)k++}
  return n?k/n:null}
function hazards(D,ens){const h=[];for(const d of D){
  if(d.c>=20)h.push([d.t,`Heavy snow expected (${d.c.toFixed(0)} cm)`]);
  else if(d.c>=10)h.push([d.t,`Significant snow (${d.c.toFixed(0)} cm)`]);
  else if(d.c>=2)h.push([d.t,`Snow likely (${d.c.toFixed(0)} cm)`]);
  const e=ens?.[d.t]; if(e&&e.p10>=.3&&!(d.c>=10))h.push([d.t,`Heavy snow possible: ${Math.round(e.p10*100)}% of ensemble runs give ≥10 cm`]);
  if(d.c>=2&&d.gust>=50)h.push([d.t,`Blowing snow / poor visibility risk (gusts ${d.gust.toFixed(0)} km/h)`]);
  if(d.tmin!=null&&d.tmin<=-15)h.push([d.t,`Dangerous cold (low ${d.tmin.toFixed(0)}°C)`]);}return h}
function derive(){
  const t=S.today||new Date().toISOString().slice(0,10);
  S.D=S.fc?days(S.fc):[]; S.past=S.D.filter(d=>d.t<t); S.fut=S.D.filter(d=>d.t>=t);
  S.metD=S.met?metDays(S.met,S.now?.utc_offset_seconds||0):null;
  S.haz=hazards(S.fut,S.ens); S.alerts=[...(S.nwsA||[]),...(S.ec||[])]; S.nAlerts=S.alerts.length+S.haz.length}
const table=D=>`<table><tr><th>Day${ks.map(k=>`<th>${M[k]}`).join('')}<th>Median<th>Agreement</tr>`+
  D.map(d=>`<tr><td>${d.t.slice(5)}${d.v.map(x=>`<td>${f1(x)}`).join('')}<td><b>${f1(d.c)}</b><td>${agree(d)}</tr>`).join('')+'</table>';

// ---------- sources (all start in parallel, each renders as soon as it lands)
const ipFallback=()=>Promise.any([
  fx('https://ipwho.is/',36e5).then(r=>{if(!r.success)throw 0;return{name:r.city,admin1:r.region,country:r.country,country_code:r.country_code,latitude:r.latitude,longitude:r.longitude}}),
  fx('https://get.geojs.io/v1/ip/geo.json',36e5).then(r=>({name:r.city,admin1:r.region,country:r.country,country_code:r.country_code,latitude:+r.latitude,longitude:+r.longitude}))]);
// own server (server.py) first: same-origin, cached, no third party in the browser; file:// or other hosts fall back
const ipPlace=()=>fx('/api/ip',36e5).catch(ipFallback).then(p=>{try{localStorage.ip=JSON.stringify(p)}catch{}return p});
const km=(a,b)=>Math.hypot((a.latitude-b.latitude)*111,(a.longitude-b.longitude)*111*Math.cos(a.latitude*Math.PI/180));
const nwsPoint=ll=>fx('https://api.weather.gov/points/'+ll,36e5);

function load(p){
  const id=++loadId,{latitude:la,longitude:lo}=p,n=p.name||'this place',cc=p.country_code;
  const now=new Date(),south=la<0,y=now.getUTCFullYear(),sy=south?y:(now.getUTCMonth()>=9?y:y-1);
  S={p,id,south,sy,st:{},try:new Set(),D:[],past:[],fut:[],haz:[],alerts:[],nAlerts:0,day:null,today:null}; rAll();
  const ll=`latitude=${la}&longitude=${lo}&timezone=auto`, pt=la.toFixed(4)+','+lo.toFixed(4), end=new Date(+now-8*864e5).toISOString().slice(0,10);
  const run=async(key,fn,set)=>{S.try.add(key);
    try{const v=await fn();if(id!=loadId)return;set(v);S.st[key]='ok'}
    catch(e){if(id!=loadId)return;S.st[key]=e.message=='404'&&key.startsWith('nws')?'na':'err'}
    derive();schedule()};
  run('live',()=>fx(`https://api.open-meteo.com/v1/forecast?${ll}&current=temperature_2m,apparent_temperature,relative_humidity_2m,snowfall,weather_code,wind_speed_10m,wind_gusts_10m&hourly=temperature_2m,snowfall,precipitation_probability,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min&forecast_days=10`),
    v=>{S.now=v;S.today=v.current.time.slice(0,10);S.day=S.day||S.today});
  run('models',()=>fx(`https://api.open-meteo.com/v1/forecast?${ll}&daily=snowfall_sum,temperature_2m_min,wind_gusts_10m_max&models=${ks}&past_days=7&forecast_days=10`),v=>S.fc=v);
  run('ens',()=>fx(`https://ensemble-api.open-meteo.com/v1/ensemble?${ll}&hourly=snowfall&models=ecmwf_ifs025,gfs025&forecast_days=10`),v=>S.ens=ensDays(v));
  run('met',()=>fx(`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${la.toFixed(4)}&lon=${lo.toFixed(4)}`),v=>S.met=v);
  if(!cc||cc=='US'){
    run('nwsA',()=>fx('https://api.weather.gov/alerts/active?point='+pt),v=>S.nwsA=v.features.map(f=>({src:'US National Weather Service',event:f.properties.event,sev:f.properties.severity,head:f.properties.headline,until:f.properties.expires})));
    run('nws',async()=>{const q=await nwsPoint(pt),P=q.properties;
      const[f,st]=await Promise.all([fx(P.forecast),fx(P.observationStations)]);
      const obs=await fx(`https://api.weather.gov/stations/${st.features[0].properties.stationIdentifier}/observations/latest`);
      return{periods:f.properties.periods,obs}},v=>S.nws=v)}
  if(!cc||cc=='CA')run('ec',()=>fx(`https://api.weather.gc.ca/collections/weather-alerts/items?f=json&limit=20&bbox=${lo-.02},${la-.02},${lo+.02},${la+.02}`),
    v=>S.ec=v.features.map(f=>({src:'Environment Canada',event:f.properties.alert_name_en,sev:f.properties.alert_type,head:(f.properties.alert_text_en||'').split('\n')[0],until:f.properties.expiration_datetime})));
  // slow / optional sources load lazily: archive when idle or when its tab opens, news+social only when their tab opens
  S.jobs={
  arch:()=>run('arch',()=>fx(`https://archive-api.open-meteo.com/v1/archive?${ll}&daily=snowfall_sum&start_date=${y-10}-01-01&end_date=${end}`,216e5,'arch'),v=>{S.arch=v;S.clim=climo(v)}),
  news:()=>run('news',()=>fx('https://api.gdeltproject.org/api/v2/doc/doc?mode=artlist&format=json&maxrecords=10&sort=datedesc&timespan=3d&query='+encodeURIComponent(`"${n}" (snow OR snowfall OR blizzard OR "winter storm")`)),v=>S.news=v),
  reddit:()=>run('reddit',()=>fx('https://www.reddit.com/search.json?sort=new&t=week&limit=8&q='+encodeURIComponent(n+' snow')),v=>S.reddit=v)};
  kick(ui.tab); setTimeout(()=>{if(id==loadId)kick('arch')},1500);
}
const NEED={compare:['arch'],history:['arch'],news:['news','reddit']};
const kick=t=>(NEED[t]||[t]).forEach(k=>{const j=S.jobs?.[k];if(j){delete S.jobs[k];j()}});
async function loadPop(){
  POP=await fx(`https://api.open-meteo.com/v1/forecast?latitude=${CITIES.map(c=>c[1])}&longitude=${CITIES.map(c=>c[2])}&current=temperature_2m,snowfall,weather_code&timezone=auto`).catch(()=>[]);
  rPop()}

// ---------- render (batched: many sources landing in one frame = one repaint)
const schedule=()=>S.raf||(S.raf=requestAnimationFrame(()=>{S.raf=0;rAll()}));
const rAll=()=>{rCur();rMap();rPop();rFc();rSum();nav()};
const nav=()=>{document.querySelectorAll('nav [data-tab]').forEach(b=>b.classList.toggle('on',b.dataset.tab==ui.tab));
  const b=$('#badge');b.hidden=!S.nAlerts;b.textContent=S.nAlerts||''};
const wait=(el,t)=>$(el).innerHTML=`<p class=dim>${t}</p>`;

// live cross-check: what each source says is happening right now
function liveRows(){const r=[],c=S.now?.current;
  if(c)r.push({s:'Open-Meteo (model analysis)',t:c.temperature_2m,d:WX(c.weather_code)[1],snow:c.snowfall>0||SNOWCODES.includes(c.weather_code)});
  const m=S.met?.properties.timeseries[0];
  if(m){const sym=m.data.next_1_hours?.summary.symbol_code||'';r.push({s:'MET Norway (gov forecast)',t:m.data.instant.details.air_temperature,d:sym.replace(/_/g,' '),snow:/snow/.test(sym)})}
  const o=S.nws?.obs?.properties;
  if(o)r.push({s:`NWS station ${esc(String(o.station||'').split('/').pop())} (US gov, observed)`,t:o.temperature?.value,d:o.textDescription,snow:/snow/i.test(o.textDescription||'')});
  return r}
const verdict=r=>{const k=r.filter(x=>x.snow).length;return r.length<2?'':k?`❄️ ${k} of ${r.length} sources report snow now`:`✓ ${r.length} sources agree: no snow now`};

function rCur(){
  if(!S.p)return wait('#cur','Finding your location from your IP…');
  if(!S.now)return wait('#cur',S.st.live=='err'?'Live weather unavailable.':'Loading…');
  const c=S.now.current,H=S.now.hourly,i0=H.time.findIndex(t=>t.slice(0,13)>=c.time.slice(0,13)),
    next=H.snowfall.slice(i0,i0+24).reduce((a,b)=>a+b,0),[ic,tx]=WX(c.weather_code),
    tm=new Date(c.time).toLocaleTimeString('en',{hour:'numeric',minute:'2-digit'});
  $('#cur').innerHTML=`<h2>Current Weather</h2><small>${tm} · ${esc(S.p.name)}</small>
  <div class=big><div class=ico>${ic}</div><div><div class=t>${Math.round(c.temperature_2m)}<sup>°C</sup></div><div style="font-size:19px">${tx}</div></div></div>
  <div class=stats><div><span>🌬️</span>${c.wind_speed_10m} km/h</div><div><span>💧</span>${c.relative_humidity_2m}%</div><div><span>❄️</span>${f1(c.snowfall)} cm/h</div><div><span>🌨️</span>${f1(next)} cm</div></div>
  <small>wind · humidity · snow now · next 24 h</small>
  <p style="margin:8px 0 0;font-size:13px">${verdict(liveRows())}</p>
  ${S.nAlerts?`<button class=chip data-tab=alerts>⚠️ ${S.nAlerts} warning${S.nAlerts>1?'s':''}</button>`:''}`;
}
function rMap(){
  if(!S.p?.latitude)return;
  const{latitude:la,longitude:lo}=S.p;
  $('#map').innerHTML=`<iframe loading=lazy title="Map" src="https://www.openstreetmap.org/export/embed.html?bbox=${lo-.6},${la-.4},${lo+.6},${la+.4}&layer=mapnik&marker=${la},${lo}"></iframe>
  <div class=ov><button id=gps title="Use my device location" aria-label="Use my device location">🎯</button></div><div class=tag>📍 ${esc(S.p.name)}${S.p.country?', '+esc(S.p.country):''}</div>`;
}
let mapKey;const _rMap=rMap;rMap=()=>{const k=S.p&&S.p.latitude+','+S.p.longitude;if(k!=mapKey){mapKey=k;_rMap()}}; // don't reload the map iframe on every repaint
function rPop(){
  const P=[].concat(POP);
  $('#pop').innerHTML=`<div class=row><h2>Snowy Places</h2><small>live</small></div><ul>`+
  (P.length?CITIES.map((c,i)=>{const w=P[i]?.current;if(!w)return'';const[ic,tx]=WX(w.weather_code);
    return`<li><button data-city=${i}><span style="font-size:24px">${ic}</span><span>${c[0]}<br><small>${tx}</small></span><span class=s>${Math.round(w.temperature_2m)}°<br>❄️ ${f1(w.snowfall)}</span></button></li>`}).join(''):'<li class=dim>Loading…</li>')+'</ul>';
}
function rFc(){
  if(!S.now)return wait('#fc',S.st.live=='err'?'Forecast unavailable.':'Forecast loading…');
  const d=S.now.daily, snow=Object.fromEntries(S.D.map(x=>[x.t,x.c]));
  $('#fc').innerHTML=`<div class=row><h2>Forecast</h2><div class=seg>${[7,10].map(n=>`<button data-span=${n} class="${ui.span==n?'on':''}">${n} Days</button>`).join('')}</div></div><ul>`+
  d.time.slice(0,ui.span).map((t,i)=>{const e=S.ens?.[t];return`<li class="${t==S.day?'on':''}"><button data-day=${t}><span style="font-size:24px">${WX(d.weather_code[i])[0]}</span><b>${Math.round(d.temperature_2m_max[i])}° / ${Math.round(d.temperature_2m_min[i])}°</b><small>${dl(t)}</small><span class=sn>❄️ ${f1(snow[t])}${e?` · ${Math.round(e.p1*100)}%`:''}</span></button></li>`}).join('')+'</ul><small class=dim>❄️ cm (median of 7 models) · % chance ≥1 cm (ensemble)</small>';
}

const TABS=[['sum','Summary'],['hourly','Hourly'],['compare','Compare'],['history','History'],['alerts','Warnings'],['news','News & Social']];
function rSum(){
  const el=$('#sum');
  if(!S.now){el.className='card';return wait('#sum',S.st.live=='err'?'No data.':'Loading…')}
  const sn=S.D.find(d=>d.t==S.day)?.c>=.5; el.className='card'+(sn?' snowing':'');
  const src=SRC.filter(([k])=>S.try.has(k)&&S.st[k]!='na').map(([k,l])=>(S.st[k]=='ok'?'✓ ':S.st[k]?'✗ ':'⏳ ')+l).join(' · ');
  el.innerHTML=`<div class=row><h2>Summary</h2><div class=seg>${TABS.map(([k,l])=>`<button data-tab=${k} class="${ui.tab==k?'on':''}">${l}</button>`).join('')}</div></div>
  <div class=body>${({sum:tChart,hourly:tHourly,compare:tCompare,history:tHistory,alerts:tAlerts,news:tNews}[ui.tab])()}</div>
  <p class=dim style="margin:10px 0 0;font-size:12px">${src}</p>`;
}
function dayIdx(){const H=S.now.hourly;
  return S.day==S.today?Math.max(H.time.findIndex(t=>t.slice(0,13)>=S.now.current.time.slice(0,13)),0):H.time.findIndex(t=>t.startsWith(S.day))}
function tChart(){
  const H=S.now.hourly,i0=dayIdx(),idx=[...Array(12)].map((_,k)=>i0+k*2).filter(i=>i<H.time.length);
  const W=1000,x0=95,dx=(W-x0-10)/12,T=idx.map(i=>H.temperature_2m[i]),mn=Math.min(...T),mx=Math.max(...T);
  const X=k=>x0+(k+.5)*dx, Y=t=>120-(t-mn)/((mx-mn)||1)*50;
  let path=`M${X(0)},${Y(T[0])}`;
  T.forEach((t,k)=>{if(k)path+=` C${(X(k-1)+X(k))/2},${Y(T[k-1])} ${(X(k-1)+X(k))/2},${Y(t)} ${X(k)},${Y(t)}`});
  const L=(txt,x,y,o='')=>`<text x=${x} y=${y} text-anchor=middle fill="#fff" ${o}>${txt}</text>`;
  let s=`<svg viewBox="0 0 ${W} 280" style="min-width:680px;width:100%;font-size:15px"><defs><linearGradient id=g x1=0 y1=0 x2=0 y2=1><stop stop-color="#fff" stop-opacity=.35 /><stop offset=1 stop-color="#fff" stop-opacity=0 /></linearGradient></defs>
  <path d="${path} L${X(T.length-1)},170 L${X(0)},170Z" fill=url(#g) /><path d="${path}" fill=none stroke="#fff" stroke-opacity=.5 stroke-width=2 />
  <text x=0 y=202 fill="#fff" opacity=.8>Snow cm</text><text x=0 y=230 fill="#fff" opacity=.8>Chance</text>`;
  idx.forEach((i,k)=>{const sn=(H.snowfall[i]||0)+(H.snowfall[i+1]||0);
    s+=L(Math.round(T[k])+'°',X(k),Y(T[k])-14)+L(WX(H.weather_code[i])[0],X(k),182,'font-size=20')
      +L(f1(sn),X(k),206,sn>0?'fill="#8fd0ff" font-weight=700':'')+L((H.precipitation_probability[i]??'–')+'%',X(k),232)
      +L(k==0&&S.day==S.today?'Now':hh(H.time[i]),X(k),264,'opacity=.8');
    if(k&&+H.time[i].slice(11,13)<+H.time[idx[k-1]].slice(11,13)){const x=(X(k-1)+X(k))/2;
      s+=`<line x1=${x} x2=${x} y1=30 y2=250 stroke="#fff" stroke-opacity=.4 stroke-dasharray="4 4" />`+L(dl(H.time[i].slice(0,10)).split(' ')[0],x+30,24)}});
  return s+L(S.day==S.today?'Today':dl(S.day),x0+30,24)+'</svg>';
}
function tHourly(){
  const H=S.now.hourly,r=H.time.map((_,i)=>i).filter(i=>H.time[i].startsWith(S.day));
  return`<table><tr><th>Time<th><th>Temp<th>Snow cm<th>Chance</tr>`+r.map(i=>`<tr><td>${hh(H.time[i])}<td>${WX(H.weather_code[i])[0]}<td>${Math.round(H.temperature_2m[i])}°<td>${f1(H.snowfall[i])}<td>${H.precipitation_probability[i]??'–'}%</tr>`).join('')+'</table>';
}
function tCompare(){
  const lr=liveRows();
  let h=`<h3 style="margin-top:0">Right now — who says what</h3>`+(lr.length?`<table><tr><th>Source<th>Temp<th>Conditions<th>Snow?</tr>`+
    lr.map(x=>`<tr><td>${x.s}<td>${x.t==null?'–':Math.round(x.t)+'°'}<td>${esc(x.d||'–')}<td>${x.snow?'❄️ yes':'no'}</tr>`).join('')+`</table><p>${verdict(lr)}</p>`:'<p class=dim>Loading…</p>');
  h+=`<h3>Chance of snow — future, compared (cm)</h3>`;
  if(!S.fut.length)h+='<p class=dim>Loading…</p>';
  else h+=`<table><tr><th>Day<th>Models median<th>Ensemble ≥1 cm<th>Ensemble ≥10 cm<th>Likely range<th>MET Norway est.<th>Climate ≥1 cm<th>Model agreement</tr>`+
    S.fut.map(d=>{const e=S.ens?.[d.t];return`<tr><td>${dl(d.t)}<td><b>${f1(d.c)}</b>${heat(e?.p1)}${heat(e?.p10)}<td>${e?f1(e.lo)+' – '+f1(e.hi):'–'}<td>${S.metD?f1(S.metD[d.t]??null):'–'}${heat(climChance(d.t))}<td>${agree(d)}</tr>`}).join('')+
    `</table><small>Ensemble = share of ~80 ECMWF+GFS runs reaching the amount; likely range = 10th–90th percentile. Climate = how often the last 10 years had ≥1 cm within ±3 days of that date. MET Norway = government forecast, snow estimated from its precipitation + symbol.</small>`;
  h+=`<h3>7 weather models side by side (cm)</h3>`+(S.fut.length?table(S.fut)+'<small>ECMWF (EU) · NOAA GFS (US gov) · DWD ICON (DE gov) · ECCC GEM (Canada gov) · MF ARPEGE (France gov) · UKMO (UK gov) · JMA (Japan gov)</small>':'<p class=dim>Loading…</p>');
  if(S.nws){const s=S.nws.periods.filter(x=>/snow|blizzard|flurr/i.test(x.detailedForecast)).slice(0,4);
    h+=`<h3>Official NWS forecast (snow mentions)</h3>`+(s.length?'<ul class=l>'+s.map(x=>`<li><b>${esc(x.name)}:</b> ${esc(x.detailedForecast)}</li>`).join('')+'</ul>':'<p>NWS forecast mentions no snow.</p>');}
  return h;
}
function tHistory(){
  let h=S.past.length?`<h3 style="margin-top:0">Last 7 days (model analysis)</h3>${table(S.past)}`:'';
  if(!S.clim)return h+(S.st.arch=='err'?'<p>Archive unavailable.</p>':'<p class=dim>Loading 10-year archive…</p>');
  const T={...S.clim.T};T[S.sy]=(T[S.sy]||0)+S.past.reduce((s,d)=>s+(d.c||0),0);
  const sk=Object.keys(T).sort().slice(-8),mx=Math.max(...sk.map(k=>T[k]),1),mm=Math.max(...S.clim.mon,1);
  return h+`<h3>Season totals ${S.south?'(calendar year)':'(Oct–Sep)'}</h3><table>`+sk.map(k=>`<tr><td>${S.south?k:k+'–'+String(+k+1).slice(2)}<td><span class=bar style="width:${T[k]/mx*50}%"></span> ${cm(T[k])}</tr>`).join('')+
    `</table><h3>Typical monthly snowfall (10-year average)</h3><table>`+S.clim.mon.map((x,i)=>`<tr><td>${MONTHS[i]}<td><span class=bar style="width:${x/mm*50}%"></span> ${cm(x)}</tr>`).join('')+
    '</table><small>ERA5 reanalysis (ECMWF/Copernicus via Open-Meteo). Current season includes the last 7 days of model median.</small>';
}
function tAlerts(){
  let h=S.alerts.map(a=>`<div class=warn><b>${esc(a.event)}</b> (${esc(a.sev)}) — ${esc(a.head)}<br><small>${esc(a.src)} · until ${esc(until(a.until))}</small></div>`).join('');
  h+=S.haz.map(([t,m])=>`<div class=note><b>${dl(t)}</b> ${m} <small>(model-based, not official)</small></div>`).join('');
  const cc=S.p?.country_code,g=[...(GOV[cc]||[]),...(EU.includes(cc)?[['MeteoAlarm (Europe)','https://meteoalarm.org']]:[]),['WMO severe weather','https://severeweather.wmo.int']];
  return(h||'<p>No active official alerts or hazardous snow in the next 10 days. ✅</p>')+
    `<h3>Official government sources</h3><p>${g.map(([n,u])=>`<a href="${u}" target=_blank rel=noopener>${n}</a>`).join(' · ')}</p>
    <small>Live alert feeds built in: US National Weather Service, Environment Canada. Other countries publish no browser-readable feed, so use the links above.</small>`;
}
function tNews(){
  const q=encodeURIComponent((S.p.name||'')+' snow'), a=S.news?.articles||[], r=S.reddit?.data?.children||[];
  return`<h3 style="margin-top:0">News (last 3 days)</h3>`+(S.news?(a.length?'<ul class=l>'+a.map(x=>`<li><a href="${esc(x.url)}" target=_blank rel=noopener>${esc(x.title)}</a> <small>${esc(x.domain)}</small></li>`).join('')+'</ul>':'<p>No recent snow news found.</p>'):`<p class=dim>${S.st.news=='err'?'News source unavailable right now.':'Loading…'}</p>`)+
  `<h3>Social posts <small>(unverified eyewitness reports)</small></h3>`+(S.reddit?(r.length?'<ul class=l>'+r.map(c=>`<li><a href="https://reddit.com${esc(c.data.permalink)}" target=_blank rel=noopener>${esc(c.data.title)}</a> <small>r/${esc(c.data.subreddit)}</small></li>`).join('')+'</ul>':'<p>No recent Reddit posts.</p>'):`<p class=dim>${S.st.reddit=='err'?'Reddit unavailable right now.':'Loading…'}</p>`)+
  `<p><small>Search live: <a href="https://bsky.app/search?q=${q}" target=_blank rel=noopener>Bluesky</a> · <a href="https://x.com/search?f=live&q=${q}" target=_blank rel=noopener>X</a> · <a href="https://www.google.com/search?tbm=nws&q=${q}" target=_blank rel=noopener>Google News</a></small></p>`;
}

// ---------- search dropdown: results appear instantly, snow preview fills in from one batched call
const showRes=(list,pv)=>$('#res').innerHTML=list.length?list.map((a,i)=>{const c=pv?.[i],w=c?.current,sn=c?.daily?.snowfall_sum?.reduce((x,y)=>x+(y||0),0);
  return`<button data-res=${i}><span>${esc(a.name)} <small>${esc([a.admin1,a.country].filter(Boolean).join(', '))}</small></span><span class=pv>${w?`${WX(w.weather_code)[0]} ${Math.round(w.temperature_2m)}° · ❄️ ${f1(sn)} cm/3d`:'…'}</span></button>`}).join(''):'<button disabled>No place found</button>';
let tm;$('#q').oninput=e=>{clearTimeout(tm);const q=e.target.value.trim();
  if(q.length<2)return $('#res').innerHTML='';
  tm=setTimeout(async()=>{
    const r=await fx('https://geocoding-api.open-meteo.com/v1/search?count=8&name='+encodeURIComponent(q),36e5).catch(()=>({}));
    const list=results=r.results||[]; showRes(list);
    if(!list.length)return;
    const pv=[].concat(await fx(`https://api.open-meteo.com/v1/forecast?latitude=${list.map(a=>a.latitude)}&longitude=${list.map(a=>a.longitude)}&current=temperature_2m,weather_code&daily=snowfall_sum&forecast_days=3&timezone=auto`,3e5).catch(()=>[]));
    if(results===list)showRes(list,pv)},150)};
$('#q').onkeydown=e=>{if(e.key=='Enter')$('#res button[data-res="0"]')?.click()};

// ---------- events
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-tab],[data-span],[data-day],[data-city],[data-res],#gps,#refresh');
  if(!b){$('#res').innerHTML='';return}
  const d=b.dataset;
  if(d.tab)return go(()=>{ui.tab=d.tab;kick(d.tab);rSum();nav();$('#sum').scrollIntoView({behavior:'smooth',block:'nearest'})});
  if(d.span){ui.span=+d.span;return rFc()}
  if(d.day){S.day=d.day;if(ui.tab!='sum'&&ui.tab!='hourly')ui.tab='sum';return go(()=>{rFc();rSum();nav()})}
  if(d.city){const c=CITIES[d.city];return load({name:c[0],latitude:c[1],longitude:c[2],country_code:c[3]})}
  if(d.res){$('#res').innerHTML='';return load(results[d.res])}
  if(b.id=='refresh'){mem.clear();return S.p&&load(S.p)}
  if(b.id=='gps')navigator.geolocation.getCurrentPosition(p=>load({name:'My location',latitude:p.coords.latitude,longitude:p.coords.longitude}),()=>alert('Location permission denied'));
});
setInterval(()=>S.p&&load(S.p),6e5); // live refresh every 10 min (cache TTL matches)

// ---------- boot: last known location renders instantly, IP detection confirms/corrects it in parallel
loadPop();
let last;try{last=JSON.parse(localStorage.ip)}catch{}
if(last)load(last);
ipPlace().then(p=>{if(!last||km(last,p)>25)load(p)}).catch(()=>last||wait('#cur','Could not detect your location — search for a place above.'));
