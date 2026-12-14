import { plannerCategory, plannerCost, plannerTime } from './journeyPlanner.ts';
import type { JourneyStop } from '../components/JourneyPlanner';

export type DayInfo = {
  booked?:boolean; requested_order?:number; replaced?:string[]; earliest_start?:number;
  trip_date?:string; trip_start?:string; trip_budget?:number; stay_reserve?:number; trip_travelers?:number;
  nightly_allowance?:number; rooms?:number; free_minutes?:number; wish_order?:string; wish_gap?:string;
  region_city?:string; open_time?:string; self_stay?:boolean; day_path?:[number,number][];
};
export function journeyFields(row:DayInfo) {
  const {booked,requested_order,replaced,earliest_start,trip_date,trip_start,trip_budget,stay_reserve,
    trip_travelers,nightly_allowance,rooms,free_minutes,wish_order,wish_gap,region_city,self_stay,day_path}=row;
  return {booked,requested_order,replaced,earliest_start,trip_date,trip_start,trip_budget,stay_reserve,trip_travelers,
    nightly_allowance,rooms,free_minutes,wish_order,wish_gap,region_city,self_stay,day_path};
}
export function swapLabel(stop:JourneyStop){
  if(stop.is_hotel)return '换住宿';
  const label=plannerCategory(stop.category||stop.tags?.[0]);
  return /餐|吃|寻味|美食/.test(label)||/餐厅|饭店|面馆|火锅/.test(stop.name)?'换餐厅':'换景点';
}
export function shownPrice(stop:JourneyStop){
  if(stop.is_hotel)return stop.nightly_allowance?'每间预留 ¥'+stop.nightly_allowance:'';
  const raw=stop.cost_estimate??stop.cost;
  if(typeof raw==='string'&&/待|暂无|未知|未核实|未确认|供应商|无报价|无数据/.test(raw))return '';
  const text=plannerCost(raw);
  return text==='费用待确认'?'':text;
}
export function journeyMoney(routes:JourneyStop[]) {
  const budget=Number(routes[0]?.trip_budget)||0;
  const reserve=Number(routes[0]?.stay_reserve)||0;
  let pending=0, subtotal=0, priced=0;
  for(const s of routes){
    if(s.is_hotel)continue;
    const text=String(s.cost_estimate??s.cost??'').trim();
    const matched=text.match(/^(?:约\s*)?[¥￥]?\s*(\d+(?:\.\d+)?)\s*元?$/);
    if(matched||text==='免费'){subtotal+=matched?Number(matched[1]):0;priced++;}
    else pending++;
  }
  return {budget,reserve,pending,subtotal,priced};
}
export const money=(amount:number)=>'¥'+amount.toLocaleString('zh-CN',{maximumFractionDigits:2});
export function reviewDay(stops:JourneyStop[],needsNight:boolean){
  if(!stops.length)return ['缺少当天安排'];
  const issues:string[]=[];
  const first=stops[0];
  if(needsNight&&!stops.some(s=>s.is_hotel))issues.push('补充住处');
  if(first.arrival_leg && ['unknown','connection'].includes(first.arrival_leg.source))issues.push('确认接驳');
  if(first.arrival_leg && (first.arrival_leg.minutes||0)>=240)issues.push('长途在路上');
  if(first.schedule_note)issues.push(first.schedule_note);
  if(stops.some(s=>s.open_time?.includes('预约')||s.desc?.includes('预约')))issues.push('核对预约');
  if(stops.some(s=>s.is_hotel&&!s.booked))issues.push('核实住宿');
  return issues;
}
export function tripChecklist(city:string,days:number[],routes:JourneyStop[],season:string){
  const items=['核对证件、车票和返程时间','下载离线路书，保存集合地点'];
  if(days.length>1)items.push('逐晚核对住宿地址和入住时间');
  if(routes.some(s=>/山|徒步|公园|自然/.test(s.name+(s.category||''))))items.push('准备防滑鞋、饮水和雨具');
  if(routes.some(s=>/自驾/.test(s.transport||s.arrival_leg?.label||'')))items.push('确认停车点、加油或充电安排');
  items.push(({spring:'带上轻便外套与折叠伞',summer:'准备遮阳帽和防晒用品',autumn:'备好早晚添衣的外套',winter:'带上保暖衣物和手套'} as Record<string,string>)[season]||'按预报准备衣物');
  return [...items,'出发前查看'+city+'的最新天气'];
}
export function offlineText(city:string,days:number[],routes:JourneyStop[],checks:string[],done:string[]){
  const lines=['OmniRoute · '+city+' · '+days.length+' 天','离线快照，出行前请核对开放时间、班次和住宿。'];
  for(const day of days){
    const stops=routes.filter(s=>(s.day||1)===day),first=stops[0],leg=first?.arrival_leg;
    lines.push('','第 '+day+' 天  '+(first?.trip_date||''));
    if(!first)lines.push('尚未安排');
    if(leg)lines.push((leg.depart||'时间待定')+' 从'+leg.origin+'出发 · '+leg.label+' · 预计抵达 '+(leg.arrive||'待核实'));
    if(first?.schedule_note)lines.push(first.schedule_note);
    for(const stop of stops){
      lines.push([plannerTime(stop.time),stop.name,stop.address,shownPrice(stop)].filter(Boolean).join(' · '));
      if(stop.stay_note)lines.push(stop.stay_note);
      if(stop.free_minutes)lines.push('自由活动 '+stop.free_minutes+' 分钟');
      if(stop.transport)lines.push('  → '+stop.transport);
    }
    if(day!==days.at(-1)&&!stops.some(s=>s.is_hotel||s.stay_note))lines.push(routes[0]?.self_stay?'住宿自理':'住处待确认');
  }
  lines.push('','准备清单',...checks.map(c=>(done.includes(c)?'[完成] ':'[  ] ')+c));
  return lines.join('\n');
}
