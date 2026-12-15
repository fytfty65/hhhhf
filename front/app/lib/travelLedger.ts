import type { JourneyStop } from '../components/JourneyPlanner';
import { journeyMoney } from './journeyTools.ts';

export type Receipt = {id:string;category:string;amount_cents:number;currency:string;note:string;covers?:string};
export type Ledger = {expenses:Receipt[];cny_cents:Record<string,number>;budget_cents:number};
export type Line = {id:string;day:number;name:string;low:number;high:number;known:boolean;paid?:string};

// Keep the same line on retiming, but never pay for a replacement attraction with an old ticket.
function placeId(s:JourneyStop){
  const text=JSON.stringify([s.name,s.lnglat]);
  let hash=2166136261;
  for(let i=0;i<text.length;i++)hash=Math.imul(hash^text.charCodeAt(i),16777619);
  return (hash>>>0).toString(36);
}
export function reconcile(routes:JourneyStop[],days:number[],ledger?:Ledger){
  const linked=new Map<string,string>();
  let paid=0;
  for(const receipt of ledger?.expenses||[]){
    paid+=ledger!.cny_cents[receipt.id];
    for(const key of receipt.covers?.split(',')||[])linked.set(key,receipt.id);
  }
  const lines:Line[]=[];
  const first=routes[0];
  const repeats=new Map<string,number>();
  const nights=Math.max(0,days.length-1);
  const reserve=Math.round((first?.stay_reserve||0)*100);
  days.forEach((day,i)=>{
    const rows=routes.filter(r=>(r.day||1)===day);
    for(const row of rows.filter(r=>!r.is_hotel)){
      const raw='stop:'+day+':'+placeId(row);
      const n=(repeats.get(raw)||0)+1;
      repeats.set(raw,n);
      const id=raw+':'+n;
      const {priced,subtotal,upper}=journeyMoney([{...row,trip_travelers:first?.trip_travelers}]);
      lines.push({id,day,name:row.name,low:Math.round(subtotal*100),high:Math.round((upper??subtotal)*100),
        known:!!priced,paid:linked.get(id)});
    }
    if(i<nights){
      const hotel=rows.find(r=>r.is_hotel);
      const cost=reserve?Math.floor(reserve*(i+1)/nights)-Math.floor(reserve*i/nights):
        Math.round((hotel?.nightly_allowance||0)*(hotel?.rooms||1)*100);
      const id='night:'+day;
      lines.push({id,day,name:'第 '+day+' 晚 · '+(hotel?.name||'住宿'),known:cost>0,low:cost,high:cost,paid:linked.get(id)});
    }
  });
  const unpaid=lines.filter(l=>!l.paid);
  const low=unpaid.reduce((s,l)=>s+l.low,0);
  const high=unpaid.reduce((s,l)=>s+l.high,0);
  return {lines,low,high,paid,unknown:unpaid.filter(l=>!l.known).length,
    limit:ledger?.budget_cents||Math.round((first?.trip_budget||0)*100)};
}
