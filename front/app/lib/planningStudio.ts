import { PROVINCE_DATA } from '../data/provinceData.ts';

export type Transport = 'transit' | 'walk' | 'taxi' | 'drive';
export const STUDIO_TRANSPORT = {
  transit: { label: '地铁 / 公交', radius: 12 }, walk: { label: '徒步 / 慢行', radius: 3 },
  taxi: { label: '打车 / 网约', radius: 20 }, drive: { label: '自驾出行', radius: 35 },
} as const;
export const STUDIO_STYLES = ['寻味探索', '悠闲慢游', '人文古迹', '自然风光'] as const;
export type StudioPin = { name: string; lnglat: [number, number]; note: string; style: string; selected?: boolean; companions?: string[]; outline?: [number, number][] };
export type StudioDraft = { city: string; days: number; date: string; travelers: number; party: string; transport: Transport; styles: string[]; weights: Record<string, number>; pins: string[] };
// Editorial inspiration locations, not live recommendations or verified businesses.
const chengdu: StudioPin[] = [
  { name:'奎星楼街', lnglat:[104.0526,30.6704], note:'街巷寻味', style:'寻味探索' },
  { name:'玉林片区', lnglat:[104.0593,30.6250], note:'茶馆与慢生活', style:'悠闲慢游' },
  { name:'浣花溪公园', lnglat:[104.0283,30.6594], note:'沿着绿意走', style:'自然风光' },
  { name:'文殊院', lnglat:[104.0734,30.6796], note:'院落里的旧时光', style:'人文古迹' },
  { name:'杜甫草堂', lnglat:[104.0233,30.6609], note:'诗意成都', style:'人文古迹' },
];
export const STUDIO_CITIES: Record<string, { center:[number, number]; province:string }> = {
  成都:{center:[104.056,30.657],province:'四川省'}, 西安:{center:[108.94,34.26],province:'陕西省'},
  杭州:{center:[120.1577,30.2589],province:'浙江省'}, 北京:{center:[116.397,39.9181],province:'北京市'},
  上海:{center:[121.4905,31.2403],province:'上海市'}, 重庆:{center:[106.5826,29.5657],province:'重庆市'},
  武威:{center:[102.638,37.929],province:'甘肃省'}, 乌鲁木齐:{center:[87.6168,43.8256],province:'新疆维吾尔自治区'},
};
export function studioCity(city:string) { return STUDIO_CITIES[city.replace(/市$/, '')]; }
export function studioPins(city:string):StudioPin[] {
  const known = studioCity(city);
  if (city.replace(/市$/, '') === '成都') return chengdu;
  if (!known) return [];
  return (PROVINCE_DATA[known.province]?.hotspots ?? []).filter(p=>Math.hypot((p.lnglat[0]-known.center[0])*.85,p.lnglat[1]-known.center[1])<.7).map(p=>({name:p.name,lnglat:p.lnglat,note:p.type==='food'?'寻味灵感':'城市风景',style:p.type==='food'?'寻味探索':'人文古迹'}));
}
export function buildStudioIntent(d:StudioDraft, notes:string) {
  const total = d.styles.reduce((sum,s)=>sum+(d.weights[s] ?? 5),0) || 1;
  return [
    `本次确认目的地：${d.city.trim()}，计划游玩${d.days}天，${d.travelers}人同行（${d.party}）。目的地、天数和人数以本次确认为准。`,
    d.date ? `出发日期：${d.date}。` : '',
    `市内出行：${STUDIO_TRANSPORT[d.transport].label}；优先把每天活动安排在约${STUDIO_TRANSPORT[d.transport].radius}公里的参考范围内，实际可达性以道路和交通为准。`,
    `旅行风格：${d.styles.map(s=>`${s} ${Math.round((d.weights[s]??5)/total*100)}%`).join('、') || '均衡体验'}。`,
    d.pins.length ? `想去的地方：${d.pins.join('、')}。请核对开放情况并优先安排。` : '',
    notes.trim() ? `旅行心愿：${notes.trim()}` : '',
  ].filter(Boolean).join('\n');
}
/** A spherical reference ring; never an isochrone or a promise of accessibility. */
export function comfortRing(center:[number,number], km:number) {
  const [lon,lat]=center.map(n=>n*Math.PI/180), distance=km/6371;
  return Array.from({length:97},(_,i)=>{
    const bearing=i/96*Math.PI*2;
    const y=Math.asin(Math.sin(lat)*Math.cos(distance)+Math.cos(lat)*Math.sin(distance)*Math.cos(bearing));
    const x=lon+Math.atan2(Math.sin(bearing)*Math.sin(distance)*Math.cos(lat),Math.cos(distance)-Math.sin(lat)*Math.sin(y));
    return [x*180/Math.PI,y*180/Math.PI];
  });
}
