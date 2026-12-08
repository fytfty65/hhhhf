import type { StudioPin } from './planningStudio.ts';

export type StudioDestination = { available: boolean; query: string; center?: [number,number]; resolvedLabel?: string; source?: string; message?: string; places?: {name:string;lnglat:[number,number];type?:string;address?:string}[] };
export function validDestinationCoordinate(value:unknown):value is [number,number] {
  return Array.isArray(value)&&value.length===2&&value.every(Number.isFinite)&&Math.abs(value[0])<=180&&Math.abs(value[1])<=90&&Boolean(value[0]||value[1]);
}
export function destinationPins(data: StudioDestination): StudioPin[] {
  const unique = new Map<string,StudioPin>();
  for(const place of data.places||[]) {
    if(!place.name?.trim()||!validDestinationCoordinate(place.lnglat)||unique.has(place.name))continue;
    const type=place.type||'';
    const style=/餐饮|美食|小吃|餐厅/.test(type)?'寻味探索':/公园|自然|山|湖|森林|海滨/.test(type)?'自然风光':/步行街|街区|茶/.test(type)?'悠闲慢游':'人文古迹';
    unique.set(place.name,{name:place.name,lnglat:place.lnglat,style,note:style==='自然风光'?'沿着绿意走':style==='悠闲慢游'?'街巷里的慢时光':style==='寻味探索'?'在地寻味':'城市的人文记忆'});
  }
  return [...unique.values()];
}

/** Frame a coherent local walk instead of shrinking an entire city into dots.
 * Selected stops always remain available, even when the travel style changes.
 */
export function selectDestinationPins(all:StudioPin[], styles:string[], selected:string[]):StudioPin[] {
  if(!all.length)return [];
  const first=all.find(p=>styles.includes(p.style))||all[0];
  const distance=(a:StudioPin,b:StudioPin)=>Math.hypot((a.lnglat[0]-b.lnglat[0])*Math.cos(a.lnglat[1]*Math.PI/180),a.lnglat[1]-b.lnglat[1])*111.32;
  const ranked=all.filter(p=>p!==first).sort((a,b)=>distance(first,a)-distance(first,b));
  const result=[first];
  for(const pin of ranked) {
    if(result.length>=3)break;
    if(result.every(p=>distance(p,pin)>.35))result.push(pin);
  }
  for(const pin of all)if(selected.includes(pin.name)&&!result.includes(pin))result.push(pin);
  return result;
}
