"use strict";

// Site-specific values: an announced calendar date, not an exact release time.
const CONFIG={
  staleMinutes:120, refreshMinutes:5,
  releaseDate:"2026-12-29T00:00:00+09:00",
  releaseLabel:"帯域制御解除予定日（時刻未確認）"
};
const COLORS={router:"#a3b4c8","4":"#57b8fa","4-google":"#63d7a4","6":"#f5a55b","6-google":"#b69bfa",grid:"#344256",text:"#a3b3c7",event:"#e6c272"};
const TARGETS=[["router","RTX1300"],["4","Cloudflare IPv4"],["4-google","Google IPv4"],["6","Cloudflare IPv6"],["6-google","Google IPv6"]];
const PHASES=[["dns_ms","DNS","#9cacc2"],["tcp_ms","TCP","#6ca7d3"],["tls_ms","TLS","#3a7ad8"],["wait_ms","Request/TTFB","#efb356"],["body_ms","Body","#57cba1"]];
const HTTP=[["IPv4",COLORS["4"]],["IPv6",COLORS["6"]]];
const clock=new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const shortClock=new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const $=id=>document.getElementById(id);
const num=v=>typeof v==="number"&&Number.isFinite(v);
const date=v=>clock.format(new Date(v))+" JST";
const fmt=(v,n=1)=>num(v)?v.toLocaleString("en-US",{maximumFractionDigits:n,minimumFractionDigits:n}):"—";
const time=r=>Date.parse(r.timestamp);
const avg=values=>{const a=values.filter(num);return a.length?a.reduce((s,x)=>s+x,0)/a.length:null};
let data=null,range=24,metric="mean_ms",loading=false,loadError=false;
const plots={};

function setValue(id,value,unit,digits=1){
  const el=$(id);el.replaceChildren(document.createTextNode(fmt(value,digits)));
  if(num(value)){const small=document.createElement("small");small.textContent=" "+unit;el.append(small);}
}
function status(){
  const el=$("freshness");
  if(!data){el.textContent=loadError?"取得失敗":"読み込み中";el.dataset.kind=loadError?"error":"unknown";return;}
  if(loadError){el.textContent="最新データ取得失敗";el.dataset.kind="error";return;}
  const latest=Math.min(Date.parse(data.status.latest_measurement),Date.parse(data.status.latest_http_measurement));
  const age=(Date.now()-latest)/60000;
  const stale=!Number.isFinite(age)||age>CONFIG.staleMinutes;
  el.textContent=stale?"STALE · 更新遅延":"FRESH · 更新正常";
  el.dataset.kind=stale?"stale":"fresh";
}
function latestCards(){
  for(const [key] of TARGETS){
    const r=data.ping.filter(x=>x.target===key).at(-1);
    const prefix=key==="router"?"router":"v"+key;
    // Tolerate a cached older HTML document during a frontend update.
    if(!$(prefix+"-rtt")||!$(prefix+"-detail"))continue;
    setValue(prefix+"-rtt",r?.mean_ms,"ms",2);
    const observed=r&&[r.transmitted,r.received,r.parsed,r.mean_ms].some(num);
    $(prefix+"-detail").textContent=observed
      ? `${num(r.loss_pct)?"Loss "+fmt(r.loss_pct,1)+"%":"Loss 不明"} · ${shortClock.format(new Date(r.timestamp))}`
      : "未計測";
  }
  for(const [protocol] of HTTP){
    const r=data.http.filter(x=>x.protocol===protocol).at(-1),prefix=protocol==="IPv4"?"v4":"v6";
    setValue(prefix+"-http",r?.ok?r.total_ms:null,"ms",0);
    $(prefix+"-http-detail").textContent=r?`HTTP ${r.http_code||"—"} · curl ${r.exit_code??"—"} · ${shortClock.format(new Date(r.timestamp))}`:"観測なし";
  }
  $("last-sample").textContent="最終観測 "+date(data.status.latest_measurement);
}
function niceMax(v,minimum=1){
  const n=Math.max(v||0,minimum),power=10**Math.floor(Math.log10(n));
  const z=n/power;return [1,2,2.5,5,10].find(x=>x>=z)*power;
}
function legend(container,series,bar=false){
  const el=document.createElement("div");el.className="legend";
  for(const s of series){const item=document.createElement("span"),sw=document.createElement("i");
    sw.className="swatch"+(bar?" bar":"");sw.style.background=s.dash?`repeating-linear-gradient(to right, ${s.color} 0 ${s.dash[0]}px, transparent ${s.dash[0]}px ${s.dash[0]+s.dash[1]}px)`:s.color;item.append(sw,document.createTextNode(s.label));el.append(item);}
  container.append(el);
}
class Plot{
  constructor(id){
    this.el=$(id);this.wrap=document.createElement("div");this.wrap.className="canvas-wrap";
    this.canvas=document.createElement("canvas");this.canvas.setAttribute("role","img");this.canvas.setAttribute("aria-label",this.el.closest(".panel").querySelector("h2").textContent);
    this.tip=document.createElement("div");this.tip.className="tip";this.tip.hidden=true;this.wrap.append(this.canvas,this.tip);
    this.el.append(this.wrap);this.ctx=this.canvas.getContext("2d");
    this.observer=new ResizeObserver(()=>this.draw());this.observer.observe(this.wrap);
    this.canvas.addEventListener("pointermove",e=>this.pointer(e));
    this.canvas.addEventListener("pointerdown",e=>this.pointer(e));
    this.canvas.addEventListener("pointerleave",()=>{this.hover=null;this.tip.hidden=true;this.draw();});
  }
  update(spec){
    this.spec=spec;this.hover=null;this.tip.hidden=true;
    this.el.querySelector(".legend")?.remove();legend(this.el,spec.series,spec.type==="stack");
    this.el.append(this.wrap);this.draw();
  }
  draw(){
    const s=this.spec;if(!s)return;
    const w=this.wrap.clientWidth,h=this.wrap.clientHeight,dpr=Math.min(devicePixelRatio||1,2);
    if(w<80||h<80)return;
    const c=this.canvas; c.width=Math.round(w*dpr);c.height=Math.round(h*dpr);const ctx=this.ctx;ctx.setTransform(dpr,0,0,dpr,0,0);
    const b={left:58,right:w-13,top:12,bottom:h-35};this.bounds=b;
    const x=t=>b.left+(t-s.minX)/(s.maxX-s.minX)*(b.right-b.left);
    const y=v=>b.bottom-v/s.maxY*(b.bottom-b.top);
    this.x=x;this.y=y;
    ctx.font="10px system-ui,sans-serif";ctx.lineWidth=1;ctx.strokeStyle=COLORS.grid;ctx.fillStyle=COLORS.text;ctx.textAlign="right";ctx.textBaseline="middle";
    for(let i=0;i<=4;i++){const val=s.maxY*i/4,yy=y(val);ctx.beginPath();ctx.moveTo(b.left,yy);ctx.lineTo(b.right,yy);ctx.stroke();ctx.fillText(fmt(val,val<10&&val%1!==0?2:val%1!==0?1:0),b.left-7,yy);}
    ctx.textAlign="left";ctx.textBaseline="top";ctx.fillText(s.unit,4,0);
    const n=w>=530?5:w>=360?4:3;ctx.textBaseline="top";
    for(let i=0;i<n;i++){const t=s.minX+(s.maxX-s.minX)*i/(n-1),xx=x(t);
      ctx.strokeStyle=COLORS.grid;ctx.beginPath();ctx.moveTo(xx,b.top);ctx.lineTo(xx,b.bottom);ctx.stroke();
      ctx.textAlign=i===0?"left":i===n-1?"right":"center";ctx.fillText(shortClock.format(new Date(t)),xx,b.bottom+9);
    }
    if(!s.points.length){ctx.textAlign="center";ctx.fillText("表示期間にデータがありません",w/2,h/2);return;}
    ctx.save();ctx.beginPath();ctx.rect(b.left,b.top,b.right-b.left,b.bottom-b.top+1);ctx.clip();
    const event=Date.parse(CONFIG.releaseDate);
    if(event>=s.minX&&event<=s.maxX){ctx.strokeStyle=COLORS.event;ctx.setLineDash([5,4]);ctx.beginPath();ctx.moveTo(x(event),b.top);ctx.lineTo(x(event),b.bottom);ctx.stroke();ctx.setLineDash([]);}
    if(s.type==="stack"){
      const times=s.points.map(p=>p.t);
      for(let i=0;i<s.points.length;i++){
        const p=s.points[i];if(s.series.some(a=>!num(p.values[a.key])))continue;
        const gap=Math.min(i?times[i]-times[i-1]:3600000,i<times.length-1?times[i+1]-times[i]:3600000,3600000);
        const width=Math.max(1,Math.min(30,Math.abs(x(p.t+gap*.72)-x(p.t))));
        let sum=0;for(const a of s.series){const v=p.values[a.key];ctx.fillStyle=a.color;ctx.fillRect(x(p.t)-width/2,y(sum+v),width,y(sum)-y(sum+v));sum+=v;}
      }
    }else{
      const drawOrder=[...s.series].sort((a,b)=>Number(Boolean(a.dash))-Number(Boolean(b.dash)));
      for(const a of drawOrder){
        ctx.strokeStyle=a.color;ctx.fillStyle=a.color;ctx.lineWidth=1.9;ctx.setLineDash(a.dash||[]);ctx.beginPath();let prev=null;
        for(const p of s.points){const v=p.values[a.key];if(!num(v)){prev=null;continue;}const xx=x(p.t),yy=y(v);
          if(prev!==null&&p.t-prev<=90*60000)ctx.lineTo(xx,yy);else ctx.moveTo(xx,yy);prev=p.t;}
        ctx.stroke();ctx.setLineDash([]);
        for(const p of s.points){if(!p.failedKeys?.includes(a.key))continue;const xx=x(p.t),yy=b.bottom-5;ctx.strokeStyle=a.color;ctx.lineWidth=1.7;ctx.beginPath();ctx.moveTo(xx-3,yy-3);ctx.lineTo(xx+3,yy+3);ctx.moveTo(xx+3,yy-3);ctx.lineTo(xx-3,yy+3);ctx.stroke();}
        if(s.points.length<=300){for(const p of s.points){const v=p.values[a.key];if(!num(v))continue;if(a.key==="6-google"){ctx.strokeRect(x(p.t)-4.8,y(v)-4.8,9.6,9.6);}else{ctx.beginPath();ctx.arc(x(p.t),y(v),a.dash?4.2:2.5,0,Math.PI*2);if(a.dash)ctx.stroke();else ctx.fill();}}}
      }
    }
    if(this.hover){const xx=x(this.hover.t);ctx.strokeStyle="#e6edf7";ctx.lineWidth=1;ctx.setLineDash([3,4]);ctx.beginPath();ctx.moveTo(xx,b.top);ctx.lineTo(xx,b.bottom);ctx.stroke();ctx.setLineDash([]);}
    ctx.restore();
    if(s.type!=="stack"&&s.series.every(a=>s.points.every(p=>!num(p.values[a.key])))){ctx.textAlign="center";ctx.fillStyle=COLORS.text;ctx.fillText("有効な観測値なし",w/2,h/2);}
    if(s.type==="stack"&&!s.points.some(p=>s.series.every(a=>num(p.values[a.key])))){ctx.textAlign="center";ctx.fillStyle=COLORS.text;ctx.fillText("内訳を取得できた観測なし",w/2,h/2);}
  }
  pointer(e){
    const s=this.spec;if(!s||!s.points.length||!this.bounds)return;
    const r=this.canvas.getBoundingClientRect(),xx=e.clientX-r.left,b=this.bounds;
    if(xx<b.left||xx>b.right){this.hover=null;this.tip.hidden=true;this.draw();return;}
    const t=s.minX+(xx-b.left)/(b.right-b.left)*(s.maxX-s.minX);
    let p=s.points.reduce((best,v)=>Math.abs(v.t-t)<Math.abs(best.t-t)?v:best,s.points[0]);
    this.hover=p;this.tip.replaceChildren();const head=document.createElement("strong");head.textContent=shortClock.format(new Date(p.t))+" JST";this.tip.append(head);
    for(const a of s.series){const row=document.createElement("div"),label=document.createElement("span"),value=document.createElement("span");label.className="tip-label";label.textContent=a.label;value.textContent=num(p.values[a.key])?fmt(p.values[a.key],2)+" "+s.unit:"—";row.append(label,value);this.tip.append(row);}
    if(p.failures?.length){const row=document.createElement("div");row.textContent=p.failures.join(" / ");this.tip.append(row);}
    this.tip.hidden=false;this.tip.style.left=Math.max(0,Math.min(xx+10,this.wrap.clientWidth-this.tip.offsetWidth-2))+"px";this.tip.style.top="14px";this.draw();
  }
}
function group(rows,key,value){
  const map=new Map();
  for(const r of rows){const t=time(r);if(!map.has(t))map.set(t,{t,values:{},failures:[]});const p=map.get(t);p.values[r[key]]=r[value];if(r.ok===false){p.failures.push(r.protocol+" failure (curl "+r.exit_code+")");(p.failedKeys ||= []).push(r.protocol);}}
  return [...map.values()].sort((a,b)=>a.t-b.t);
}
function stats(rows){
  const body=$("stats");body.replaceChildren();
  for(const [key,label] of TARGETS){const rs=rows.filter(r=>r.target===key),tr=document.createElement("tr");
    const good=rs.filter(r=>num(r.transmitted)&&r.transmitted>0&&num(r.received)),tx=good.reduce((a,r)=>a+r.transmitted,0),rx=good.reduce((a,r)=>a+r.received,0);
    const weighted=rs.filter(r=>num(r.mean_ms)&&num(r.parsed)&&r.parsed>0),n=weighted.reduce((a,r)=>a+r.parsed,0);
    const mean=n?weighted.reduce((a,r)=>a+r.mean_ms*r.parsed,0)/n:null;
    for(const v of [label,...($("stats-count-header")?[fmt(good.length,0)]:[]),fmt(mean,2),fmt(avg(rs.map(r=>r.p95_ms)),2),fmt(avg(rs.map(r=>r.p99_ms)),2),tx?fmt(100*(tx-rx)/tx,2)+"%":"—"]){const td=document.createElement("td");td.textContent=v;tr.append(td);}body.append(tr);
  }
}
function render(){
  if(!data)return;
  const latest=Math.max(...[data.status.latest_measurement,data.status.latest_http_measurement].map(Date.parse));
  const first=Math.min(data.ping.reduce((m,r)=>Math.min(m,time(r)),Infinity),data.http.reduce((m,r)=>Math.min(m,time(r)),Infinity));
  const min=range==="all"?first:Math.max(first,latest-range*3600000);
  const span=Math.max(latest-min,3600000),pad=Math.min(span*.025,1800000);
  const minX=min-pad,maxX=latest+pad+(latest===min?1800000:0);
  const ping=data.ping.filter(r=>time(r)>=min),http=data.http.filter(r=>time(r)>=min);
  $("period").textContent=date(min)+"  —  "+date(latest)+" · "+new Set(ping.map(r=>r.timestamp)).size+" sessions";
  $("event-note").textContent=CONFIG.releaseLabel+"："+CONFIG.releaseDate.slice(0,10)+"（該当範囲の縦破線は日付境界）";
  // Distinct dash patterns and hollow markers keep Google series visible
  // even when several targets report identical packet loss.
  const targets=TARGETS.map(([key,label])=>({key,label,color:COLORS[key],dash:key==="4-google"?[5,3]:key==="6-google"?[2,4]:null}));
  const https=HTTP.map(([key,color])=>({key,label:key,color}));
  const phase=PHASES.map(([key,label,color])=>({key,label,color}));
  const max=(rows,field)=>niceMax(rows.reduce((a,r)=>Math.max(a,num(r[field])?r[field]:0),0));
  function renderPlot(id,spec){(plots[id] ||= new Plot(id)).update({minX,maxX,...spec});}
  renderPlot("rtt-plot",{type:"line",series:targets,points:group(ping,"target",metric),maxY:max(ping,metric),unit:"ms"});
  renderPlot("http-plot",{type:"line",series:https,points:group(http,"protocol","total_ms"),maxY:max(http,"total_ms"),unit:"ms"});
  renderPlot("loss-plot",{type:"line",series:targets,points:group(ping,"target","loss_pct"),maxY:niceMax(ping.reduce((a,r)=>Math.max(a,r.loss_pct||0),0),1),unit:"%"});
  const phaseMax=niceMax(http.reduce((a,r)=>Math.max(a,PHASES.every(([k])=>num(r[k]))?PHASES.reduce((sum,[k])=>sum+r[k],0):0),0));
  for(const [protocol] of HTTP){const points=http.filter(r=>r.protocol===protocol).map(r=>({t:time(r),values:Object.fromEntries(PHASES.map(([k])=>[k,r[k]]))}));
    renderPlot(protocol==="IPv4"?"phase4-plot":"phase6-plot",{type:"stack",series:phase,points,maxY:phaseMax,unit:"ms"});}
  stats(ping);latestCards();status();
}
async function load(){
  if(loading)return;loading=true;$("reload").disabled=true;
  try{
    const get=async name=>{const r=await fetch("./data/"+name+".json",{cache:"no-store"});if(!r.ok)throw Error(name+".json HTTP "+r.status);return r.json();};
    const [ping,http,state]=await Promise.all([get("ping"),get("http"),get("status")]);
    if(!Array.isArray(ping)||!ping.length||!Array.isArray(http)||!http.length||state.schema_version!==1)throw Error("unsupported or empty JSON");
    if(ping.length!==state.ping_rows||http.length!==state.http_rows||ping.at(-1).timestamp!==state.latest_measurement||http.at(-1).timestamp!==state.latest_http_measurement)throw Error("JSON snapshot mismatch; retry after publication");
    if(![...ping,...http].every(r=>Number.isFinite(time(r))))throw Error("invalid timestamp");
    data={ping,http,status:state};loadError=false;$("message").hidden=true;render();
  }catch(err){loadError=true;$("message").textContent="データ取得エラー："+err.message+(data?"（前回取得データを表示中）":"");$("message").hidden=false;status();}
  finally{loading=false;$("reload").disabled=false;}
}
$("range").addEventListener("click",e=>{const b=e.target.closest("button[data-hours]");if(!b)return;range=b.dataset.hours==="all"?"all":Number(b.dataset.hours);for(const el of $("range").querySelectorAll("button"))el.setAttribute("aria-pressed",String(el===b));render();});
$("rtt-stat").addEventListener("change",e=>{metric=e.target.value;render();});
$("reload").addEventListener("click",load);
setInterval(status,30000);setInterval(load,CONFIG.refreshMinutes*60000);
load();
