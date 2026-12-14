'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { ArrowRight, Check, ChevronRight, Download, Map, Moon, RefreshCw, Wallet, X } from 'lucide-react';
import type { JourneyStop } from './JourneyPlanner';
import type { JourneyEdit } from '../lib/planningStudio';
import { useFocusTrap } from '../lib/useFocusTrap';
import { journeyMoney, money, offlineText, reviewDay, shownPrice, swapLabel } from '../lib/journeyTools';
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

export function SwapPanel({day,index,stop,close,apply}:{day:number;index:number;stop:JourneyStop;close:()=>void;apply:(edit:JourneyEdit)=>void}){
  const [name,setName]=useState('');
  const label=swapLabel(stop);
  const change=(action:JourneyEdit['action'])=>{apply({action,index,day,name:stop.name,search:name.trim()||undefined});close();};
  return <JournalDialog title={label} close={close}>
    <div className={styles.target}><small>第 {day} 天 · 第 {index+1} 站</small><h3>{stop.name}</h3>
      <p>{stop.booked?'这家住处已标记为订好。请先取消标记，实际订单不会受影响。':'只替换这一站，重新核对前后路程。找不到合适的地点时会保留原安排。'}</p></div>
    {!stop.booked&&<form onSubmit={e=>{e.preventDefault();change('swap');}}>
      <label>有想去的{label.slice(1)}吗？<input maxLength={80} value={name} onChange={e=>setName(e.target.value)} placeholder="可填写名称，留空就在附近找"/></label>
      <button className={styles.action} type="submit"><RefreshCw size={15}/>{name.trim()?'按名称查找并替换':'在附近换一'+(stop.is_hotel||label==='换餐厅'?'家':'处')}</button>
      {(index>0||day>1)&&!name.trim()&&<button className={styles.link} type="button" onClick={()=>change('shorter')}>换到离上一站更近的地方 <ArrowRight size={14}/></button>}
    </form>}
    {stop.is_hotel&&<button className={styles.link} onClick={()=>change('booked')}><Check size={15}/>{stop.booked?'取消已订标记':'我已自行订好这家'}</button>}
  </JournalDialog>;
}

export function JourneyOverview({city,days,routes,close,jump,map,download}:Trip&{close:()=>void;jump:(day:number)=>void;map:()=>void;download:()=>void}){
  const [only,setOnly]=useState(false);
  const rows=days.map(day=>{
    const stops=routes.filter(n=>(n.day||1)===day);
    return {day,stops,stay:stops.find(n=>n.is_hotel),notes:reviewDay(stops,day!==days.at(-1)&&!routes[0]?.self_stay)};
  });
  const pending=rows.filter(r=>r.notes.length);
  const nights=rows.filter(r=>r.stay).length;
  return <JournalDialog title="全程总览" close={close}>
    <div className={styles.target}>
      <small>{days.length} 天 · {Math.max(0,days.length-1)} 晚 {routes[0]?.trip_travelers?' · '+routes[0].trip_travelers+' 人':''}</small>
      <h3>{city} · 旅行手记</h3>
      <p>{routes[0]?.self_stay?'住宿自行安排':nights+' 晚有住宿建议或已选住处'} · {routes.filter(n=>!n.is_hotel).length} 处停留</p>
      <div className={styles.links}><button onClick={map}><Map size={14}/>全程地图</button><button onClick={download}><Download size={14}/>下载离线路书</button></div>
    </div>
    <nav><button onClick={()=>setOnly(false)} aria-pressed={!only}>全部日期</button><button aria-pressed={only} onClick={()=>setOnly(true)}>需留意 · {pending.length} 天</button></nav>
    {only&&!pending.length&&<p>暂时没有需要处理的提醒。</p>}
    {(only?pending:rows).map(({day,stops,stay,notes})=><button key={day} className={styles.day} onClick={()=>jump(day)}>
      <b>{String(day).padStart(2,'0')}</b><span><strong>{stops[0]?.trip_date?.slice(5)} {stops[0]?.region_city||stops[0]?.name||'尚待安排'}</strong>
        <small>{stops.filter(s=>!s.is_hotel).map(n=>n.name).join(' → ')}</small>
        {stay&&<small><Moon size={12}/> {stay.name} · {stay.booked?'已自行预订':'建议住处'}</small>}
        {notes.length>0&&<em>{notes.join(' · ')}</em>}</span><ChevronRight size={15}/>
    </button>)}
  </JournalDialog>;
}

export function BudgetSheet({routes,stops,day,account}:Pick<Trip,'routes'>&{stops:JourneyStop[];day:number;account:()=>void}){
  const {budget,subtotal,priced,pending,reserve}=journeyMoney(routes);
  const [cap,setCap]=useState('');
  const limit=Number(cap)||budget;
  const available=limit-subtotal-reserve;
  return <div className={styles.budget}>
    <div className={styles.target}>
      <small>全程 · {routes[0]?.trip_travelers||''}{routes[0]?.trip_travelers?' 人同行':''}</small>
      <h3>{limit?'旅行预算 '+money(limit):'旅行预算手账'}</h3>
      <label>试算全程预算（元）<input value={cap} type="number" min={0} placeholder={budget?String(budget):'输入预算上限'} onChange={e=>setCap(e.target.value)}/></label>
      {limit>0&&<progress aria-label="预算使用参考" max={limit} value={Math.min(limit,subtotal+reserve)}/>}
      <div className={styles.line}>有参考价的 {priced} 项 <strong>{priced?money(subtotal):'待补充'}</strong></div>
      <div className={styles.line}>住宿预留 <strong>{reserve?money(reserve):'未设置'}</strong></div>
      {limit>0&&<div className={styles.line}>{available>=0?'扣除上面两项后':'已超过预算'} <strong>{money(Math.abs(available))}</strong></div>}
      <p>还有 {pending} 处停留缺少金额。交通及其他未列费用另计，住宿按你的预留计算。试算不会修改原预算。</p>
    </div>
    <h3>第 {day} 天 · 费用明细</h3>
    {stops.map((s,i)=><div className={styles.line} key={i}><span>{s.name}</span><strong>{shownPrice(s)||'—'}</strong></div>)}
    <button className={styles.action} onClick={account}><Wallet size={15}/>打开账本，记录实际花费</button>
  </div>;
}

export function downloadTrip(trip:Trip,checks:string[],done:string[]){
  const data=offlineText(trip.city,trip.days,trip.routes,checks,done);
  const url=URL.createObjectURL(new Blob(['\ufeff',data],{type:'text/plain;charset=utf-8'}));
  const a=document.createElement('a');
  a.href=url;a.download=trip.city+'-'+trip.days.length+'天旅行手记.txt';a.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),3000);
}
