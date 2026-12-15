'use client';

import {useEffect, useRef, useState} from 'react';
import {Check, RefreshCw, Wallet, Undo2} from 'lucide-react';
import type {JourneyStop} from './JourneyPlanner';
import {apiRequest,newRequestId} from '../lib/apiClient';
import {majorToCents, MAX_MONEY_CENTS} from '../lib/money';
import {money, moneyRange} from '../lib/journeyTools';
import {reconcile, type Ledger} from '../lib/travelLedger';
import styles from './JourneyPanels.module.css';

const range=(a:number,b:number)=>moneyRange(a/100,b/100);

export function BudgetSheet({routes,days,day,account,tripId,accountOpen,onBudget}:{
  routes:JourneyStop[];days:number[];day:number;account:()=>void;tripId?:string;accountOpen?:boolean;
  onBudget:(summary:{tripId:string;cents:number})=>void;
}){
  const [ledger,setLedger]=useState<Ledger>();
  const [cap,setCap]=useState('');
  const [amount,setAmount]=useState('');
  const [items,setItems]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [retry,setRetry]=useState(0);
  const [confirm,setConfirm]=useState('');
  const request=useRef({key:'',id:''});
  const query='?trip_id='+encodeURIComponent(tripId||'');
  useEffect(()=>{
    if(!tripId||accountOpen)return;
    const controller=new AbortController();
    setError('');
    apiRequest<Ledger>('/api/v1/expenses'+query,{signal:controller.signal}).then(data=>{
      if(!controller.signal.aborted){
        setLedger(data);
        onBudget({tripId,cents:data.budget_cents});
      }
    }).catch(()=>{if(!controller.signal.aborted)setError('个人账本暂时无法同步，以下金额仅供参考。');});
    return ()=>controller.abort();
  },[query,tripId,retry,accountOpen,onBudget]);

  const {lines,paid,low,high,limit,unknown}=reconcile(routes,days,ledger);
  const chosen=lines.filter(l=>items.includes(l.id)&&!l.paid);
  const budget=majorToCents(cap)||limit;
  const difference=budget-paid-high;
  const available=!!ledger&&!!tripId&&!busy;
  const category=chosen.every(l=>l.id.startsWith('night:'))?'住宿':'行程消费';
  async function record(remove=''){
    if(!available)return;
    const cents=majorToCents(amount);
    if(!remove&&(!cents||cents<1||cents>MAX_MONEY_CENTS||!chosen.length)){setError('请选择费用项目，并填写正确的金额。');return;}
    setError('');setBusy(true);
    const body={trip_id:tripId,category,items:chosen.map(l=>l.id),currency:'CNY',amount_cents:cents,
      note:chosen.map(l=>l.name).join('、').slice(0,180)};
    const key=JSON.stringify(body);
    if(request.current.key!==key)request.current={key,id:newRequestId()};
    try{
      if(remove)await apiRequest('/api/v1/expense/'+encodeURIComponent(remove)+query,{method:'DELETE',retries:0});
      else await apiRequest('/api/v1/expense',{method:'POST',body:{...body,request_id:request.current.id},retries:0});
      setAmount('');setItems([]);setConfirm('');request.current.key='';
      setLedger(undefined);
      setRetry(x=>x+1);
    }catch(e){setError(e instanceof Error?e.message:'未确认是否入账，请刷新后核对。');}
    finally{setBusy(false);}
  }
  return <div className={styles.budget}>
    <div className={styles.target}>
      <small>我的账本 · {days.length} 天{routes[0]?.trip_travelers?' · '+routes[0].trip_travelers+' 人':''}</small>
      <h3>{unknown?'已知费用':'全程预计'} {range(paid+low,paid+high)}</h3>
      {!!budget&&<progress aria-label="已列费用占预算比例" max={budget} value={Math.min(budget,paid+high)}/>}
      <div className={styles.line}>已支付<strong>{ledger?money(paid/100):tripId?'待同步':'未关联'}</strong></div>
      <div className={styles.line}>尚未支付的预估<strong>{range(low,high)}</strong></div>
      <div className={styles.line}>{cap?'试算上限':'预算上限'}<strong>{budget?money(budget/100):'待设置'}</strong></div>
      {budget>0&&difference<0&&<p role="status">{paid>budget?'实付已超出预算 '+money((paid-budget)/100):'按已列项目的最高金额，可能超出 '+money(-difference/100)}。</p>}
      {budget>0&&difference>=0&&ledger&&<p>按已列项目的最高金额，还可留出 {money(difference/100)}。</p>}
      <p>{unknown>0&&<>另有 {unknown} 项金额或计费单位待确认。</>}交通和未列费用另计。住宿按预留金额计算{ledger?.expenses.some(e=>e.currency!=='CNY')?'，外币按账本参考汇率折算':''}。</p>
      <details><summary>试算其他预算</summary><label>预算上限（元）<input value={cap} type="number" min={0} placeholder="仅在本次试算中使用" onChange={e=>setCap(e.target.value)}/></label></details>
    </div>
    {error&&<p role="alert">{error} <button onClick={()=>{setLedger(undefined);setRetry(x=>x+1);}}><RefreshCw size={12}/> 重新同步</button></p>}
    <h3>第 {day} 天 · 对账</h3>
    <p>勾选本次已付清的项目，可切换天数合并多晚住宿。实付会替换预估，明细仅自己可见。</p>
    {lines.filter(l=>l.day===day).map(l=><button key={l.id} className={styles.costItem} disabled={!available||!!l.paid} aria-pressed={!!l.paid||items.includes(l.id)}
      onClick={()=>setItems(old=>old.includes(l.id)?old.filter(k=>k!==l.id):[...old,l.id])}>
      <i>{(l.paid||items.includes(l.id))&&<Check size={13}/>}</i><span>{l.name}</span>
      <strong>{l.paid?'已支付':l.known?range(l.low,l.high):'待询价'}</strong>
    </button>)}
    {chosen.length>0&&<form className={styles.receipt} onSubmit={e=>{e.preventDefault();void record();}}>
      <p>{chosen.map(l=>l.name).join('、')}</p>
      <label>合计实付（元）<input value={amount} required inputMode="decimal" placeholder="填写这笔实际支付的总额" onChange={e=>setAmount(e.target.value)}/></label>
      <button disabled={!available} className={styles.action}>{busy?'正在核对…':'记录 '+chosen.length+' 项实付'}</button>
    </form>}
    {(ledger?.expenses.length||0)>0&&<details className={styles.receipts}><summary>已记账 · {ledger?.expenses.length} 笔</summary>
      {ledger?.expenses.map(e=><div key={e.id} className={styles.line}><span>{e.note||e.category}{!e.covers&&' · 另计'}<br/>{money(ledger.cny_cents[e.id]/100)}</span>
        <button disabled={!available} onClick={()=>confirm===e.id?void record(e.id):setConfirm(e.id)}><Undo2 size={12}/>{confirm===e.id?'确认撤销这笔':'撤销'}</button></div>)}
      <p>撤销后会恢复对应预留，不涉及实际退款。</p>
    </details>}
    <button className={styles.action} onClick={account}><Wallet size={15}/>{tripId?'设置预算或记录额外开销':'保存行程，开启个人账本'}</button>
  </div>;
}
