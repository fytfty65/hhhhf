'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import {ArrowRight, Clock3, TrainFront, Users, UsersRound} from 'lucide-react';
import {apiRequest} from '../lib/apiClient';
import {plannerTime} from '../lib/journeyPlanner';
import {buildStudioIntent,studioPreferences} from '../lib/planningStudio';
import type {JourneyPlannerProps, JourneyStop} from './JourneyPlanner';
import {JournalDialog} from './JourneyPanels';
import styles from './JourneyPanels.module.css';

export type Change = {day:number;index:number;name:string;action:'skip'|'delay';minutes:number};
type Ballot = {decision:Change & {base:string;version:number};counts:Record<string,number>;mine:string;proposer:boolean;host:boolean;applying:boolean};

export function useDecisions(room:string,base?:string,connected=false){
  const [state,setState]=useState<Ballot>();
  const [error,setError]=useState('');
  const [posting,setPosting]=useState(false);
  const url='/api/v1/room/decision?room_id='+encodeURIComponent(room);
  const active=useRef('');
  const accept=useCallback((data:Ballot)=>{
    if(active.current!==base)return;
    if(data.decision.base!==base){setError('行程已有更新，请等待房主同步后再操作。');return;}
    setState(prev=>prev&&prev.decision.version>data.decision.version?prev:data);
    setError('');
  },[base]);
  useEffect(()=>{
    setState(undefined);setError('');
    if(!base||!room||!connected)return;
    active.current=base;
    const control=new AbortController();
    const refresh=async()=>{
      if(document.hidden)return;
      try{
        const data=await apiRequest<Ballot>(url,{signal:control.signal,retries:0,timeoutMs:5000});
        if(!control.signal.aborted)accept(data);
      }catch{if(!control.signal.aborted)setError('暂时无法同步意见，恢复连接后会自动更新。');}
    };
    void refresh();
    const timer=setInterval(refresh,6500);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{active.current='';control.abort();clearInterval(timer);document.removeEventListener('visibilitychange',refresh);};
  },[base,room,connected,url,accept]);
  async function post(operation:string,change?:Change,vote?:string,version=state?.decision.version){
    if(!state||!base||active.current!==base||!connected||posting||state.applying)return false;
    setPosting(true);setError('');
    try{
      const data=await apiRequest<Ballot>(url,{method:'POST',retries:0,
        body:{operation,base,version,vote,action:change?.action,day:change?.day,index:change?.index,
          name:change?.name,minutes:change?.minutes}});
      accept(data);
      return active.current===base&&data.decision.base===base;
    }catch(e){setError(e instanceof Error?e.message:'未同步，请稍候再试。');return false;}
    finally{setPosting(false);}
  }
  return {state:state?.decision.base===base?state:undefined,error,posting,post};
}
type Decisions=ReturnType<typeof useDecisions>;
type OpenChange=(change:Change,version?:number)=>void;

export function DecisionCard({room,open}:{room:Decisions;open:OpenChange}){
  const {state,error,posting,post}=room;
  const d=state?.decision;
  if(!d?.action||!state)return <p>{error||'在「每天怎么玩」里选择「临时调整」，就能向同行人发起表决。'}</p>;
  const disabled=posting||state.applying;
  return <section className={styles.decision}>
    <small><UsersRound size={14}/> 第 {d.day} 天 · {state.applying?'房主正在调整':'有一项提议'}</small>
    <h3>{d.action==='skip'?'跳过'+d.name:d.name+' 晚到 '+d.minutes+' 分钟'}</h3>
    <div className={styles.poll}>{[['yes','赞成'],['later','可以晚点'],['no','保留原计划']].map(([v,label])=>
      <button key={v} disabled={disabled} aria-pressed={state.mine===v} onClick={()=>void post('vote',undefined,state.mine===v?'':v)}>
        {label} {state.counts[v]||0}</button>)}</div>
    <p>每人一票，可改选或再次点击撤回。房主确认后更新行程。</p>
    <div className={styles.links}>
      <button disabled={disabled} onClick={()=>open(d,d.version)}>{state.host?'试排并决定':'查看影响'}<ArrowRight size={13}/></button>
      {(state.host||state.proposer)&&<button disabled={disabled} onClick={()=>void post('close')}>{state.host?'保留原安排':'撤回提议'}</button>}
    </div>
    {error&&<p role="alert">{error}</p>}
  </section>;
}

export function ReturnCard({stop}:{stop?:JourneyStop}){
  const leg=stop?.return_leg;
  if(!leg)return null;
  return <div className={styles.decision}>
    <small><TrainFront size={14}/> 返程 · {leg.station} · {leg.time} 出发</small>
    <h3>{leg.conflict?'返程时间有冲突':leg.latest?'预计最晚 '+leg.latest+' 离开'+stop?.name:'请核实返程路程'}</h3>
    <p>{leg.minutes?(leg.source==='route'?'路线参考 ':'接驳估算 ')+leg.minutes+' 分钟':'路程待核实'} · 提前 {leg.buffer} 分钟到站。请按实际票面和当天路况复核。</p>
  </div>;
}

type Trial={problem?:string;choices?:{revision?:string;problem?:string;timeline?:JourneyStop[]}[]};
export function ChangeSheet({p,change,version,room,close,discuss}:{
  p:JourneyPlannerProps;change:Change;version?:number;room:Decisions;close:()=>void;discuss:()=>void;
}){
  const [edit,setEdit]=useState(change);
  const [trial,setTrial]=useState<Trial>();
  const [error,setError]=useState('');
  const [retry,setRetry]=useState(0);
  const alive=useRef(true);
  const shared=version!==undefined;
  const {day,index,name}=edit;
  const today=p.routes.filter(n=>(n.day||1)===day);
  const target=today[index];
  const oldVersion=shared&&version!==room.state?.decision.version;
  const invalid=!target||target.name!==name||target.booked||target.is_hotel||target.appointment!=null ||
    today.slice(index).some(s=>p.visitedKeys?.includes(day+':'+s.name)||(day===p.days[p.activeDayIndex]&&p.visited.has(s.name)));
  useEffect(()=>{
    if(invalid||oldVersion)return;
    alive.current=true;
    const control=new AbortController();
    const timer=setTimeout(()=>{
      apiRequest<Trial>('/api/v1/planning/journey-preview',{method:'POST',signal:control.signal,retries:0,timeoutMs:21000,
        body:{kind:'change',city:p.city,preferences:{...studioPreferences(p.draft),trip_days:p.days.length,
          intent:p.draft?buildStudioIntent(p.draft,p.intent||''):p.intent||'',current_existing_route:p.routes,
          journey_options:{...p.draft?.options,travelers:p.draft?.travelers,edit}}}}).then(data=>{
        if(!control.signal.aborted)setTrial(data);
      }).catch(()=>{if(!control.signal.aborted)setError('暂时无法核实路程，原行程已保留。');});
    },260);
    return ()=>{alive.current=false;clearTimeout(timer);control.abort();};
  },[edit,invalid,oldVersion,retry,p.draft,p.intent,p.routes,p.city,p.days.length]);
  const choice=trial?.choices?.[0];
  const problem=invalid?'已走过、已预订或已变更的安排会保留。请选择下一处未完成的地点。':oldVersion?'投票或行程已变化，请回到「一起商量」重新查看。':error||trial?.problem||choice?.problem;
  const update=(patch:Partial<Change>)=>{setTrial(undefined);setError('');setEdit({...edit,...patch});};
  const canApply=!!p.onEdit&&(p.host!==false||!p.roomCode);
  const locked=room.posting||p.busy||room.state?.applying;
  async function commit(){
    if(locked||problem||!choice?.revision)return;
    if(shared&&!await room.post('accept',undefined,undefined,version))return;
    if(!alive.current)return;
    p.onEdit?.({...edit,revision:choice.revision});close();
  }
  return <JournalDialog title={shared?'同行提议':'临时调整'} close={close}>
    <div className={styles.trialBody}>
      <div className={styles.target}><small>第 {day} 天 · 第 {index+1} 站</small><h3>{name}</h3>
        <p>{shared?(edit.action==='skip'?'跳过本站':'晚到 '+edit.minutes+' 分钟'):'从这一站开始重新安排，之前的停留保持不变。'}</p></div>
      {!shared&&!invalid&&<><nav>{(['delay','skip'] as const).map(a=><button key={a} onClick={()=>update({action:a})} aria-pressed={edit.action===a}>{a==='delay'?'晚点到达':'跳过本站'}</button>)}</nav>
        {edit.action==='delay'&&<div className={styles.poll}>{[15,30,45,60,90,120].map(minutes=><button key={minutes} aria-pressed={minutes===edit.minutes} onClick={()=>update({minutes})}>+{minutes} 分</button>)}</div>}</>}
      {problem?<p className={styles.conflict} role="alert">{problem} {error&&<button onClick={()=>{setError('');setRetry(v=>v+1);}}>重试</button>}</p>:
      !trial?<p role="status">正在核对剩余时间、预约和返程…</p>:
      <div className={styles.trial}><h3>接下来的安排</h3>
        {edit.action==='skip'&&<p>跳过 {name}，确认后从当天移除。</p>}
        {choice?.timeline?.filter((n,i)=>i>=index||n.day!==day||(edit.action==='skip'&&i===index-1)).map((n,i)=>{
          const old=p.routes.find(s=>(s.day||1)===n.day&&s.name===n.name);
          const before=plannerTime(old?.time).split('–')[0];
          const after=plannerTime(n.time).split('–')[0];
          return <div key={i} data-active={before!==after}><time>{after}</time><span>{n.day!==day?'次日 · ':''}{n.name}
            {before!==after&&<small>原定 {before}</small>}
            {n.arrival_leg&&<small>{n.arrival_leg.depart||'时间待核实'} 从{n.arrival_leg.origin}出发</small>}
            {n.transport&&<small>{n.transport}</small>}</span></div>;
        })}
        <ReturnCard stop={choice?.timeline?.find(n=>n.return_leg)}/>
        {choice?.timeline?.map((n,i)=>n.schedule_note?<p key={i}>{n.schedule_note}</p>:null)}
      </div>}
      {room.error&&<p role="alert">{room.error}</p>}
      {room.state&&!shared&&<p>发起表决只分享站点和调整方式。{room.state.decision.action?'房间已有提议，请先处理。':''}</p>}
    </div>
    {!problem&&choice?.revision&&<div className={styles.accept}>
      {!shared&&room.state&&!room.state.decision.action?<button disabled={locked} className={styles.link} onClick={async()=>{if(await room.post('propose',edit)){close();discuss();}}}><Users size={14}/>发起表决</button>:<button className={styles.link} onClick={close}>返回行程</button>}
      {canApply&&<button className={styles.action} disabled={locked} onClick={()=>void commit()}><Clock3 size={14}/>{shared?'采纳并同步':'确认调整'}</button>}
    </div>}
  </JournalDialog>;
}
