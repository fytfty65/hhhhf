'use client';

import { useEffect, useState } from 'react';
import { CalendarDays, Check, MapPin, Clock3 } from 'lucide-react';
import { apiRequest } from '../lib/apiClient';
import type { StudioDraft, TripOptions } from '../lib/planningStudio';
import styles from './PlanningStudio.module.css';

type Wishes = {
  departures:Record<string,number>; wakes:Record<string,number>; appointments:Record<string,number>;
  orders:Record<string,string[]>; issues:string[];
};
function clock(t?:number) {
  return t == null ? '' : String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0');
}
const scope=(key:string)=>key==='0'?'每天':'第 '+key+' 天';

export default function WishReview({draft,notes,save}:{draft:StudioDraft; notes:string; save:(options:TripOptions,notes:string)=>void}) {
  const [text,setText]=useState(notes);
  const [opts,setOpts]=useState<TripOptions>(draft.options||{});
  const [day,setDay]=useState('1');
  const [data,setData]=useState<Wishes>();
  const [error,setError]=useState(false);
  const [retry,setRetry]=useState(0);
  const prep=opts.prepMinutes??30;
  useEffect(()=>{
    const controller=new AbortController();
    setError(false);setData(undefined);
    const timer=setTimeout(()=>{
      apiRequest<Wishes>('/api/v1/planning/journey-preview',{
        method:'POST',signal:controller.signal,retries:0,timeoutMs:8500,
        body:{kind:'wishes',preferences:{intent:text,trip_days:draft.days,journey_options:{prepMinutes:prep,departure:opts.departure}}}
      }).then(result=>{
        if(!result?.departures||!result?.orders||!result?.appointments)throw new Error();
        if(!controller.signal.aborted)setData(result);
      }).catch(()=>{if(!controller.signal.aborted)setError(true);});
    },320);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[text,draft.days,prep,opts.departure,retry]);

  const manual=opts.dayDepartures||{};
  const time=(key:string)=>manual[key]??clock(data?.departures[key]);
  const meeting=(key:string)=>opts.appointments?.[key]??clock(data?.appointments[key]);
  function override(field:'dayDepartures'|'appointments'|'meetingPlaces',value:string){
    setOpts({...opts,[field]:{...opts[field],[day]:value}});
  }
  const days=Array.from({length:draft.days+1},(_,i)=>String(i));
  const lines=days.filter(key=>time(key)||meeting(key)||data?.orders[key]);
  const unknownDays=Array.from(new Set([...Object.keys(data?.orders||{}),...Object.keys(data?.departures||{}),...Object.keys(data?.appointments||{})])).filter(k=>Number(k)>draft.days);
  return <form className={styles.tripOptions} onSubmit={e=>{e.preventDefault();save(opts,text);}}>
    <label>旅行心愿<textarea aria-label="修改旅行心愿" rows={3} value={text} onChange={e=>setText(e.target.value)} placeholder="第二天十点起床，先去都江堰再去吃饭"/></label>
    <div className={styles.transcript} aria-live="polite">
      <strong><Check size={15}/> 已读到的时间与顺序</strong>
      {!data&&!error&&<p>正在核对…</p>}
      {error&&<p>暂时无法识别，仍可手动设置。<button type="button" onClick={()=>setRetry(r=>r+1)}>再试一次</button></p>}
      {data&&!lines.length&&<p>还没有明确的时间或先后顺序。可以在下方补充。</p>}
      {lines.map(k=><button className={styles.reviewRow} type="button" key={k} onClick={()=>setDay(k)} aria-pressed={k===day}>
        <span>{scope(k)}</span><span>
          {manual[k]===undefined&&data?.wakes[k]!=null&&<span>{clock(data.wakes[k])} 起床</span>}
          {time(k)&&<span>最早 {time(k)} 出发{manual[k]&&'（手动）'}</span>}
          {data?.orders[k]&&<span>{data.orders[k].map(t=>t==='@food'?'附近用餐':t).join(' → ')}</span>}
          {meeting(k)&&<span>{meeting(k)} 预约 · {opts.meetingPlaces?.[k]||'请补集合地点'}</span>}
        </span></button>)}
      {unknownDays.length>0&&<p role="alert">{unknownDays.map(scope).join('、')}超出本次行程，请核对天数。</p>}
      {data?.issues?.map((issue,i)=><p role="alert" key={i}>{issue}</p>)}
    </div>
    <h3><MapPin size={15}/> 第一天从哪儿出发</h3>
    <input aria-label="首日出发地" value={opts.origin||''} maxLength={80} onChange={e=>setOpts({...opts,origin:e.target.value})} placeholder="酒店、车站或地标全名（选填）"/>
    <p>用于估算首段路程。同行人可以看到出发地，请避免填写私人住址。</p>
    <h3><Clock3 size={16}/> 按天调整</h3>
    <div className={styles.optionPair}>
      <label>适用日期<select value={day} onChange={e=>setDay(e.target.value)}>{days.map(k=><option value={k} key={k}>{scope(k)}</option>)}</select></label>
      <label>起床后准备<select value={prep} onChange={e=>setOpts({...opts,prepMinutes:Number(e.target.value)})}>{[0,15,30,45,60,90].map(t=><option key={t} value={t}>{t} 分钟</option>)}</select></label>
      <label>最早出发<input type="time" value={time(day)||(day!=='0'&&manual[day]===undefined?time('0'):'')} onChange={e=>override('dayDepartures',e.target.value)}/></label>
      {day!=='0'&&<label>预约时间<input type="time" value={meeting(day)} onChange={e=>override('appointments',e.target.value)}/></label>}
    </div>
    {day!=='0'&&meeting(day)&&<label>集合地点<input value={opts.meetingPlaces?.[day]||''} maxLength={80} onChange={e=>override('meetingPlaces',e.target.value)} placeholder="填写地点全名，为签到留出 15 分钟"/></label>}
    <p>单日设置优先于每天的设置。每一天支持一个固定预约，未填地点时无法核实到场时间。</p>
    {(manual[day]!==undefined||opts.appointments?.[day]!==undefined)&&<button className={styles.restoreWish} type="button" onClick={()=>{
      const departures={...manual}, appointments={...opts.appointments};
      delete departures[day];delete appointments[day];
      setOpts({...opts,dayDepartures:departures,appointments});
    }}><CalendarDays size={14}/> 恢复{scope(day)}的识别结果</button>}
    <div className={styles.reviewFooter}><button className={styles.confirm} type="submit">保存心愿与时间 <Check size={15}/></button></div>
  </form>;
}
