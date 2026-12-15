import { PROVINCE_DATA } from '../data/provinceData.ts';

export type Transport = 'transit' | 'walk' | 'taxi' | 'drive';
export const STUDIO_TRANSPORT = {
  transit: { label: '地铁 / 公交', radius: 12 }, walk: { label: '徒步 / 慢行', radius: 3 },
  taxi: { label: '打车 / 网约', radius: 20 }, drive: { label: '自驾出行', radius: 35 },
} as const;
export const STUDIO_STYLES = ['寻味探索', '悠闲慢游', '人文古迹', '自然风光'] as const;
export type StudioPin = { name: string; lnglat: [number, number]; note: string; style: string; selected?: boolean; companions?: string[]; outline?: [number, number][] };
export type JourneyEdit = {action:'swap'|'shorter'|'later'|'break'|'booked'|'restore'|'wake'|'delay'|'skip'|'stay'; day:number; index:number; name?:string; search?:string; wake?:string; minutes?:number; choice?:[string,number[]]; revision?:string};
export type TripOptions = {
  returnStation?:string; returnTime?:string; returnBuffer?:number;
  origin?:string; prepMinutes?:number; dayDepartures?:Record<string,string>;
  appointments?:Record<string,string>; meetingPlaces?:Record<string,string>;
  departure?:string; pace?:'relaxed'|'steady'|'deep'|'fast'; returnBy?:string; budget?:number; intercity?:string;
  stay?:{habit?:string; address?:string; kind?:string; area?:string; needs?:string; rooms?:number; nightly?:number};
};
export type StudioDraft = { options?:TripOptions; city: string; days: number; date: string; travelers: number; party: string; transport: Transport | Transport[]; styles: string[]; weights: Record<string, number>; pins: string[] };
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
// Older saved drafts contain a single key. The first selection breaks ties for equal travel times.
export function studioTransport(value?: StudioDraft['transport']) {
  const selected = [...new Set((Array.isArray(value) ? value : [value]).filter(
    (key): key is Transport => !!key && Object.hasOwn(STUDIO_TRANSPORT, key),
  ))];
  const modes: Transport[] = selected.length ? selected : ['transit'];
  const options = modes.map(key => STUDIO_TRANSPORT[key]);
  return {
    modes,
    label: options.map(option => option.label).join('、'),
    radius: Math.max(...options.map(option => option.radius)),
  };
}
export function studioPreferences(draft?: StudioDraft | null) {
  return draft ? {
    transport_modes: studioTransport(draft.transport).modes,
    start_date: draft.date || undefined,
    trip_days: draft.days,
    journey_options: { ...draft.options, travelers: draft.travelers },
  } : {};
}

export function buildStudioIntent(d:StudioDraft, notes:string) {
  const travel = studioTransport(d.transport);
  const { stay, departure, pace, intercity, returnBy, budget } = d.options ?? {};
  const paceLabels = {relaxed:'松弛度假',steady:'舒适漫游',deep:'深度探索',fast:'高效打卡'};
  const total = d.styles.reduce((sum,s)=>sum+(d.weights[s] ?? 5),0) || 1;
  return [
    `本次确认目的地：${d.city.trim()}，计划游玩${d.days}天，${d.travelers}人同行（${d.party}）。目的地、天数和人数以本次确认为准。`,
    d.date ? `出发日期：${d.date}。` : '',
    `市内出行：${travel.label}，按路程灵活搭配。市内活动参考半径约${travel.radius}公里，实际可达性以道路和交通为准。`,
    d.options?.origin?.trim() ? '首日出发地：'+d.options.origin.trim() : '',
    departure ? '最早出发时间 '+departure : '',
    ...Object.entries(d.options?.dayDepartures??{}).filter(([key,t])=>Number(key)<=d.days && t).map(([key,t])=> (key==='0'?'每天':'第'+key+'天')+'最早 '+t+' 出发。'),
    ...Object.entries(d.options?.appointments??{}).filter(([key,t])=>Number(key)<=d.days && t).map(([key,t])=>'第'+key+'天 '+t+' 预约 '+(d.options?.meetingPlaces?.[key]||'地点待确认')+'，提前15分钟到场。'),
    returnBy ? '最后一天请在 '+returnBy+' 之前结束游玩，留出返程时间。' : '',
    d.options?.returnTime&&d.options.returnStation ? '返程从'+d.options.returnStation+'出发，'+d.options.returnTime+' 的班次，另留 '+(d.options.returnBuffer??40)+' 分钟进站。' : '',
    pace ? '旅行节奏 '+paceLabels[pace] : '',
    intercity ? '跨城优先考虑'+intercity+'，请注明需要确认的班次。' : '',
    budget ? '总预算 '+budget+' 元。' : '',
    d.days > 1 ? (stay?.habit==='自行安排' ? '住宿自理' : stay?.habit==='已订好' ? '住宿按我填写的住处安排。' : '除非我另有住宿安排，每晚请推荐末站附近的住处，可以连住。次日从住处出发，预留转场时间，路远时减少游玩安排。') : '',
    d.days>1 && stay && stay.habit!=='自行安排' ? ['住宿偏好', stay.kind, stay.area, stay.habit, stay.needs, (stay.rooms||1)+'间房',stay.nightly?'每晚每间预留'+stay.nightly+'元':''].filter(Boolean).join(' · '):'',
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
