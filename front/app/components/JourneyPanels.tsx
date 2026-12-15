'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Check, ChevronRight, Download, Map, Moon, RefreshCw, X } from 'lucide-react';
import type { JourneyStop } from './JourneyPlanner';
import { apiRequest } from '../lib/apiClient';
import { plannerTime } from '../lib/journeyPlanner';
import { buildStudioIntent, studioPreferences, type StudioDraft, type JourneyEdit } from '../lib/planningStudio';
import { useFocusTrap } from '../lib/useFocusTrap';
import { offlineText, reviewDay, swapLabel } from '../lib/journeyTools';
import styles from './JourneyPanels.module.css';

type Trip = {city:string;days:number[];routes:JourneyStop[]};

export function JournalDialog({title,close,children}:{title:string;close:()=>void;children:ReactNode}){
  const ref=useFocusTrap<HTMLDivElement>(true);
  useEffect(()=>{
    const handleEscape=(event:KeyboardEvent)=>{
      if(event.key==='Escape'&&!event.isComposing){event.preventDefault();close();}
    };
    document.addEventListener('keydown',handleEscape);
    return ()=>document.removeEventListener('keydown',handleEscape);
  },[close]);
  return <div className={styles.veil}>
    <button type="button" className={styles.dismiss} tabIndex={-1} aria-label="关闭弹窗背景" onClick={close}/>
    <div ref={ref} className={styles.sheet} role="dialog" aria-modal="true" aria-label={title}>
      <header><h2>{title}</h2><button aria-label="关闭窗口" onClick={close}><X size={19}/></button></header>
      {children}
    </div>
  </div>;
}

type Trial = {
  name:string; address:string; hours:string; area?:string; repeat?:boolean; revision?:string; choice?:JourneyEdit['choice'];
  duration:number|null; legs:{label:string;source:string;minutes?:number}[]; problem?:string;
  timeline?:{day:number; name:string; time:string; transport?:string; arrival_buffer?:number;
    schedule_note?:string; arrival_leg?:JourneyStop['arrival_leg']}[];
};
type TrialResult = {current:number|null; choices:Trial[]; problem?:string};
type SwapProps = {
  day:number;index:number;stop:JourneyStop;close:()=>void;apply:(edit:JourneyEdit)=>void;
  city:string;routes:JourneyStop[];days:number;draft?:StudioDraft|null;intent?:string;timing:boolean;adding?:boolean;
};

export function SwapPanel({day,index,stop,close,apply,city,routes,days,draft,intent,timing,adding}:SwapProps){
  const [name,setName]=useState('');
  const prep=draft?.options?.prepMinutes??30;
  const start=(stop.arrival_leg?.depart||plannerTime(stop.time)).match(/^(\d{1,2}):(\d\d)/);
  const initial=Math.max(0,(start?Number(start[1])*60+Number(start[2]):600)-prep);
  const [wake,setWake]=useState(String(Math.floor(initial/60)).padStart(2,'0')+':'+String(initial%60).padStart(2,'0'));
  const [results,setResults]=useState<TrialResult>();
  const [pending,setPending]=useState(false);
  const request=useRef<AbortController|null>(null);
  const [selected,setSelected]=useState(0);
  useEffect(()=>()=>request.current?.abort(),[]);
  const lodging=adding||stop.is_hotel;
  const tonight=adding?stop:routes.filter(n=>n.day===day&&!n.is_hotel).at(-1);
  const morning=routes.find(n=>n.day===day+1&&!n.is_hotel);
  const label=timing?'调起床时间':adding?'补充住宿':swapLabel(stop);
  const blocked=!adding&&!timing&&(stop.booked||stop.appointment!=null);
  const change:JourneyEdit={action:timing?'wake':adding?'stay':'swap',day,index,name:stop.name,
    search:name.trim()||undefined,wake:timing?wake:undefined};
  const current=results?.choices[selected];
  async function preview(){
    const control=new AbortController();
    request.current?.abort();request.current=control;
    setPending(true);setResults(undefined);setSelected(0);
    const prefs=studioPreferences(draft);
    try{
      const result=await apiRequest<TrialResult>('/api/v1/planning/journey-preview',{
        method:'POST',timeoutMs:22000,retries:0,signal:control.signal,
        body:{kind:'change',city,preferences:{...prefs,trip_days:days,
          intent:draft?buildStudioIntent(draft,intent||''):intent||'',
          current_existing_route:routes,journey_options:{...draft?.options,travelers:draft?.travelers,edit:change}}}
      });
      if(!Array.isArray(result?.choices))throw new Error();
      if(!control.signal.aborted)setResults(result);
    }catch{
      if(!control.signal.aborted)setResults({current:null,choices:[],problem:'这次没能核实路程，原行程已保留。请稍后重试。'});
    }finally{if(!control.signal.aborted)setPending(false);}
  }
  const diff=!timing&&results?.current!=null&&current?.duration!=null?results.current-current.duration:null;
  const heading=timing?'第 '+day+' 天的早晨':adding?'第 '+day+' 晚住在哪里':stop.name;
  return <JournalDialog title={label} close={close}>
    <div className={styles.trialBody}>
    {(!current||timing)?<><div className={styles.target}><small>{timing?city+' · 今日安排':'第 '+day+' 天 · 第 '+(index+1)+' 站'}</small><h3>{heading}</h3>
      <p>{timing?'起床后预留 '+prep+' 分钟准备。试排会保留其他日期和已订安排。':
        adding?'从今日末站到住处，再到明早第一站。可以输入酒店全名，或留空比较附近住处。':stop.booked?'已标记为订好。请先取消标记，实际订单不会受影响。':stop.appointment!=null?'这站有固定预约，请保留原地点。':'确认后，才会更新这趟行程。'}</p></div>
    {!blocked&&<form className={styles.find} onSubmit={e=>{e.preventDefault();void preview();}}>
      {timing?<label>几点起床<input required disabled={pending} type="time" value={wake} onChange={e=>{setWake(e.target.value);setResults(undefined);}}/></label>:
        <label>{lodging?'酒店或民宿名称':'想去的'+label.slice(1)}<input disabled={pending} maxLength={80} value={name} onChange={e=>{setName(e.target.value);setResults(undefined);}} placeholder="填名称，或留空在附近找"/></label>}
      <button className={styles.action} type="submit" disabled={pending}><RefreshCw size={15}/>{pending?'正在核对':timing?'试排当天':'比较地点'}</button>
    </form>}</>:<div className={styles.original}>
      <span><small>第 {day} 天 · {adding?'今日末站':'原安排'}</small><strong>{stop.name}</strong></span>
      <button type="button" onClick={()=>setResults(undefined)}>重新查找</button>
    </div>}
    <div aria-live="polite">
      {results&&!current&&<p role="alert">{results.problem||'没有找到可核实的地点，请换个名称试试。'}</p>}
      {results&&!current&&lodging&&!timing&&tonight&&<div className={styles.decision}>
        <h3>先选落脚区域</h3>
        <p>住在今晚末站附近，结束游览就能休息。{morning?'住在明早首站附近，可以把路程留在今天。':''}请核对实际交通和入住时间。</p>
        <div className={styles.links}>{[tonight,morning].map((s,i)=>s&&<a key={i} target="_blank" rel="noopener noreferrer"
          href={'https://www.amap.com/search?query='+encodeURIComponent((s.region_city||city)+' '+s.name+' 附近酒店')}>
          在高德查找{s.name}附近的住处</a>)}</div>
      </div>}
      {results&&current&&!timing&&<div className={styles.choices}>
        <p>{lodging?'今晚入住 ＋ 明早出发':'前后路程合计'}{!adding&&(' · 原安排'+(results.current==null?'待核实':'约 '+results.current+' 分钟'))}</p>
        {results.choices.map((c,i)=><button key={i} type="button" aria-pressed={selected===i} onClick={()=>setSelected(i)}>
          <span>{c.area&&<small>{c.area}</small>}<b>{selected===i&&<Check size={14}/>}{c.name}</b>
          <small>{c.legs.map((leg,j)=>(lodging?(j?'明早 ':'今晚 '):'')+leg.label+(leg.minutes?' '+leg.minutes+' 分钟':'')).join(' ＋ ')||'没有可比较的路段'}</small></span>
          <strong>{c.problem?'有冲突':c.duration==null?'待核实':(c.legs.every(l=>l.source==='route')?'约 ':'估算 ')+c.duration+' 分钟'}</strong>
        </button>)}
        <p>{[current.address,lodging?'房价与空房请自行确认':current.hours&&!/供应商|暂无|未知/.test(current.hours)?current.hours:'营业时间待核实'].filter(Boolean).join(' · ')}</p>
        {lodging&&<a className={styles.link} href={'https://www.amap.com/search?query='+encodeURIComponent((current.address||city)+' '+current.name)} target="_blank" rel="noopener noreferrer">在高德核对位置</a>}
      </div>}
      {current?.problem&&<p className={styles.conflict} role="alert">{current.problem}</p>}
      {current?.timeline&&<div className={styles.trial}>
        <h3>{diff==null?'调整后的时间':diff===0?'路程用时不变':diff>0?'路上少花 '+diff+' 分钟':'路上多花 '+(-diff)+' 分钟'}</h3>
        {current.timeline[0]?.arrival_leg&&<p>{current.timeline[0].arrival_leg.depart||'待确认'} 从{current.timeline[0].arrival_leg.origin}出发</p>}
        {current.timeline.map((n,i)=><div key={i} data-active={n.day===day&&i===index}>
          <time>{plannerTime(n.time).split('–')[0]}</time><span>{n.day!==day?'次日 · ':''}{n.name}
            {n.arrival_leg&&n.day!==day&&<small>从{n.arrival_leg.origin}出发 · {n.arrival_leg.minutes?'约 '+n.arrival_leg.minutes+' 分钟':'用时待核实'}</small>}
            {n.arrival_buffer!=null&&<small>扣除签到时间后还剩 {n.arrival_buffer} 分钟</small>}
            {n.transport&&<small>{n.transport}</small>}</span></div>)}
        {current.timeline.filter(n=>n.schedule_note).map((n,i)=><p key={i}>{n.schedule_note}</p>)}
      </div>}
    </div>
    </div>
    {current?.revision&&<div className={styles.accept}>
      <button type="button" className={styles.link} onClick={close}>保留原安排</button>
      <button className={styles.action} type="button" onClick={()=>{apply({...change,choice:current.choice,revision:current.revision});close();}}>
        {timing?'确认调整':adding?'添加住处':'确认替换'}<ArrowRight size={15}/>
      </button>
    </div>}
    {stop.is_hotel&&!timing&&<button className={styles.link} onClick={()=>{apply({action:'booked',day,index,name:stop.name});close();}}><Check size={15}/>{stop.booked?'取消已订标记':'我已自行订好这家'}</button>}
  </JournalDialog>;
}

export function JourneyOverview({city,days,routes,close,jump,map,download}:Trip&{close:()=>void;jump:(day:number)=>void;map:()=>void;download:()=>void}){
  const [only,setOnly]=useState(false);
  const rows=days.map(day=>{
    const stops=routes.filter(n=>(n.day||1)===day);
    return {day,stops,stay:stops.find(n=>n.is_hotel),notes:reviewDay(stops,day!==days.at(-1)&&!routes[0]?.self_stay)};
  });
  const pending=rows.filter(r=>r.notes.length);
  const overnight=rows.slice(0,-1);
  const booked=overnight.filter(r=>r.stay?.booked).length;
  const suggested=overnight.filter(r=>r.stay&&!r.stay.booked).length;
  const unfilled=overnight.length-booked-suggested;
  return <JournalDialog title="全程总览" close={close}>
    <div className={styles.target}>
      <small>{days.length} 天 · {Math.max(0,days.length-1)} 晚 {routes[0]?.trip_travelers?' · '+routes[0].trip_travelers+' 人':''}</small>
      <h3>{city} · 旅行手记</h3>
      <p>{routes.filter(n=>!n.is_hotel).length} 处停留</p>
      {overnight.length>0&&<div className={styles.nightTotals}><span>已订 <b>{booked}</b></span><span>建议 <b>{suggested}</b></span><span>{routes[0]?.self_stay?'自理':'待补'} <b>{unfilled}</b></span></div>}
      <div className={styles.links}><button onClick={map}><Map size={14}/>全程地图</button><button onClick={download}><Download size={14}/>下载离线路书</button></div>
    </div>
    <nav><button onClick={()=>setOnly(false)} aria-pressed={!only}>全部日期</button><button aria-pressed={only} onClick={()=>setOnly(true)}>需留意 · {pending.length} 天</button></nav>
    {only&&!pending.length&&<p>暂时没有需要处理的提醒。</p>}
    {(only?pending:rows).map(({day,stops,stay,notes})=><button key={day} className={styles.day} onClick={()=>jump(day)}>
      <b>{String(day).padStart(2,'0')}</b><span><strong>{stops[0]?.trip_date?.slice(5)} {stops[0]?.region_city||stops[0]?.name||'尚待安排'}</strong>
        <small>{stops.filter(s=>!s.is_hotel).map(n=>n.name).join(' → ')}</small>
        {stops[0]?.arrival_leg&&<small>{stops[0].arrival_leg.depart||'时间待核实'} 从{stops[0].arrival_leg.origin}出发 · {stops[0].arrival_leg.label} {stops[0].arrival_leg.minutes?'约 '+stops[0].arrival_leg.minutes+' 分钟':''}</small>}
        {day!==days.at(-1)&&<small><Moon size={12}/> {stay?stay.name+(stay.booked?' · 已订':' · 建议住处'):routes[0]?.self_stay?'住宿自理':'待补住处'}</small>}
        {stops.at(-1)?.return_leg&&<small>返程 · {stops.at(-1)?.return_leg?.station} {stops.at(-1)?.return_leg?.time}</small>}
        {notes.length>0&&<em>{notes.join(' · ')}</em>}</span><ChevronRight size={15}/>
    </button>)}
  </JournalDialog>;
}

export function downloadTrip(trip:Trip,checks:string[],done:string[]){
  const data=offlineText(trip.city,trip.days,trip.routes,checks,done);
  const url=URL.createObjectURL(new Blob(['\ufeff',data],{type:'text/plain;charset=utf-8'}));
  const a=document.createElement('a');
  a.href=url;a.download=trip.city+'-'+trip.days.length+'天旅行手记.txt';a.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),3000);
}
