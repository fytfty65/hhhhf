'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { ArrowLeft, ArrowRight, ArrowUpRight, Bookmark, CalendarDays, Check, ChevronDown, Compass, Copy, Footprints, MapPin, Plus, Minus, TrainFront, CarTaxiFront, Car, SlidersHorizontal, Users, X, Utensils, Leaf, Landmark, Mountain, LoaderCircle, Mic, Pause, Play } from 'lucide-react';
import { useJourneySeason } from './JourneySeasonProvider';
import JourneySeasonSelect, { seasonIcons } from './JourneySeasonSelect';
import WishReview from './WishReview';
import TripOptionsPanel from './TripOptionsPanel';
import ReferenceRoutePanel from './ReferenceRoutePanel';
import { useFocusTrap } from '../lib/useFocusTrap';
import { assetUrl } from '../lib/utils';
import { parseVoiceIntent } from '../lib/voiceIntent';
import { buildStudioIntent, studioTransport, STUDIO_CITIES, STUDIO_STYLES, STUDIO_TRANSPORT, type StudioDraft, type Transport } from '../lib/planningStudio';
import { travelerName } from '../lib/journeyPlanner';
import { useStudioDestination } from './useStudioDestination';
import { selectDestinationPins } from '../lib/studioDestination';
import type { RoomMember, UserProfile } from '../types';
import { restoreSeasonPreferences, SEASON_STORAGE_KEY } from '../lib/season';
import styles from './PlanningStudio.module.css';
import { seasonForDeparture } from '../lib/studioCartography';
import { SEASONS } from '../lib/season';

const MapCanvas=dynamic(()=>import('../InteractiveAmapComponent'),{ssr:false,loading:()=> <div className={styles.mapLoading}>正在铺开城市地图…</div>});
const transportIcons={transit:TrainFront,walk:Footprints,taxi:CarTaxiFront,drive:Car};
const styleIcons=[Utensils,Leaf,Landmark,Mountain];
const mapMood={spring:'春 · 花信',summer:'夏 · 微光',autumn:'秋 · 金叶',winter:'冬 · 轻雪'};
const MAP_MOTION_KEY='omni_studio_map_motion';
const accents={spring:'#a63f56',summer:'#1b6b5a',autumn:'#c05a2b',winter:'#5a4f96'};
type Props={
  initialDraft?:StudioDraft|null; onConfigurationChange?:(draft:StudioDraft)=>void; roomConnected?:boolean;
  initialDestination?:string|null; userIntent:string; setUserIntent:(value:string)=>void;
  activeMode:string; activeRole:string; onModeChange:(value:string)=>void; onRoleChange:(value:string)=>void;
  roomCode:string; members:RoomMember[]; user:UserProfile; connected:boolean; followsHost:boolean;
  onDraftChange?:(role:string,intent:string)=>void; onBack:()=>void; onSubmit:(intent:string)=>void;
  generating:boolean; error?:string|null; timedOut:boolean; elapsed:number; latestLog?:string;
  onRetry:()=>void; onCancel:()=>void; onReset:()=>void; onReconnect?:()=>void;
};
export default function PlanningStudio(p:Props) {
  const {season,story,enterSeason}=useJourneySeason();const SeasonIcon=seasonIcons[season];
  const [mapMotion,setMapMotion]=useState(false);
  const [highlighted,setHighlighted]=useState<string|null>(null);
  const [reducedMotion,setReducedMotion]=useState(true);
  useEffect(()=>{
    const preference=matchMedia('(prefers-reduced-motion: reduce)');
    const sync=()=>setReducedMotion(preference.matches);
    sync();preference.addEventListener('change',sync);
    try {const saved=localStorage.getItem(MAP_MOTION_KEY);setMapMotion(saved==='on'||(saved!=='off'&&restoreSeasonPreferences(localStorage.getItem(SEASON_STORAGE_KEY)).motionEnabled));}catch{setMapMotion(true);}
    return()=>preference.removeEventListener('change',sync);
  },[]);
  const toggleMapMotion=()=>{
    setMapMotion(!mapMotion);
    try{localStorage.setItem(MAP_MOTION_KEY,mapMotion?'off':'on');}catch{/* This preference still works for the current visit. */}
  };
  const [draft,setDraft]=useState<StudioDraft>(()=>{
    if(p.initialDraft) return p.initialDraft;
    const parsed=parseVoiceIntent(p.userIntent);
    return {city:p.initialDestination || parsed.city || '',days:parsed.days || 3,date:'',travelers:Math.max(1,p.members.length),party:p.activeMode==='solo'?'独行':'朋友',transport:'transit',styles:[p.activeRole==='寻味探索'?'寻味探索':p.activeRole==='深度探索'?'人文古迹':'悠闲慢游'],weights:{},pins:[]};
  });
  const [panel,setPanel]=useState<'city'|'dates'|'people'|'weights'|'invite'|'reference'|'options'|'review'|null>(null);
  const [citySearch,setCitySearch]=useState(draft.city);const [message,setMessage]=useState('');
  const [listening,setListening]=useState(false);const speech=useRef<any>(null);
  const popover=useFocusTrap<HTMLDivElement>(Boolean(panel));const opener=useRef<HTMLElement|null>(null);
  const locked=p.generating;
  const working=p.generating && !p.error && !p.timedOut;
  const roomOnline=p.roomConnected ?? p.connected;
  const intent=useMemo(()=>buildStudioIntent(draft,p.userIntent),[draft,p.userIntent]);
  const latest=useRef(p);latest.current=p;
  useEffect(()=>{latest.current.onConfigurationChange?.(draft);},[draft]);
  const syncValue=useRef('');
  useEffect(()=>{
    if(!draft.city || !roomOnline || locked || !p.onDraftChange) return;
    const key=p.activeRole+intent;
    if(syncValue.current===key)return;
    const timer=setTimeout(()=>{latest.current.onDraftChange?.(latest.current.activeRole,intent);syncValue.current=key;},600);
    return ()=>clearTimeout(timer);
  },[intent,p.activeRole,roomOnline,locked,draft.city,p.onDraftChange]);
  useEffect(()=>{if(!panel)return;const close=(e:KeyboardEvent)=>{if(e.key==='Escape'){setPanel(null);opener.current?.focus();}};window.addEventListener('keydown',close);return ()=>window.removeEventListener('keydown',close);},[panel]);
  useEffect(()=>()=>speech.current?.abort(),[]);
  useEffect(()=>{if(!message)return;const timer=setTimeout(()=>setMessage(''),3500);return()=>clearTimeout(timer);},[message]);
  const open=(value:typeof panel)=>{opener.current=document.activeElement as HTMLElement;setPanel(value);};
  const close=()=>{setPanel(null);opener.current?.focus();};
  const update=(patch:Partial<StudioDraft>)=>setDraft(previous=>({...previous,...patch}));
  const travel = studioTransport(draft.transport);
  const toggleTransport = (mode: Transport) => {
    const modes = travel.modes.includes(mode)
      ? travel.modes.filter(key => key !== mode)
      : [...travel.modes, mode];
    if (!modes.length) return setMessage('请至少保留一种出行方式');
    update({ transport: modes });
  };
  const togglePin=(name:string)=>setDraft(previous=>({...previous,pins:previous.pins.includes(name)?previous.pins.filter(n=>n!==name):[...previous.pins,name]}));
  const discovery=useStudioDestination(draft.city,p.user.isLoggedIn);
  const knownCity=discovery.destination;
  const pins=selectDestinationPins(discovery.pins,draft.styles,draft.pins);
  const travelers = p.members.map((m, i) => ({
    ...m, name: travelerName(m.id === p.user.id ? p.user.nickname || m.name : m.name, `同行伙伴 ${i + 1}`),
  }));
  const mapPins=pins.map(pin=>({...pin,selected:draft.pins.includes(pin.name),companions:travelers.filter(m=>m.id!==p.user.id&&m.intent.includes(pin.name)).map(m=>m.name)}));
  const toggleStyle=(name:string)=>{
    if(!draft.styles.includes(name)&&draft.styles.length===3){setMessage('选出最心动的三种就好。');return;}
    const next=draft.styles.includes(name)?draft.styles.filter(s=>s!==name):[...draft.styles,name];
    update({styles:next});
    const primary=next[0];p.onRoleChange(primary==='寻味探索'?'寻味探索':primary==='悠闲慢游'?'休闲漫步':primary?'深度探索':p.activeRole);
  };
  const copy=async()=>{try{await navigator.clipboard.writeText(p.roomCode);setMessage('房间码已复制，发给想一起出发的人。');}catch{open('invite');setMessage('暂时无法复制，可在同行窗口中选中房间码。');}};
  const voice=()=>{
    if(listening){speech.current?.stop();return;}
    const w=window as any, Recognition=w.SpeechRecognition||w.webkitSpeechRecognition;
    if(!Recognition){setMessage('这个浏览器暂不支持语音，请直接写下心愿。');return;}
    const rec=new Recognition();rec.lang='zh-CN';rec.onresult=(e:any)=>latest.current.setUserIntent(`${latest.current.userIntent} ${e.results?.[0]?.[0]?.transcript||''}`.trim());rec.onend=()=>setListening(false);rec.onerror=()=>{setListening(false);setMessage('没有听清，请重试或直接输入。');};speech.current=rec;try{rec.start();setListening(true);}catch{setListening(false);}
  };
  const chooseCity=(city:string)=>{if(!city.trim())return;update({city:city.trim(),pins:[]});close();};
  const submit=()=>{if(!draft.city){open('city');return;}p.onSubmit(intent);};
  const busyText=p.latestLog?.trim();
  return <main className={styles.root} data-season={season} data-testid="planning-studio">
    <div className={styles.shell}>
      <header className={styles.topbar}>
        <div className={styles.brand}><button onClick={p.onBack} aria-label="返回大厅"><ArrowLeft size={18}/><span>返回大厅</span></button><i/><b>OmniRoute<span> / 行程工坊</span></b></div>
        <div className={styles.topTools}><JourneySeasonSelect/>{p.roomCode && <button className={styles.room} onClick={copy} title="复制房间码"><Copy size={13}/>{p.roomCode}<i data-online={roomOnline}/><span>{roomOnline?`${p.members.length} 人在线`:'正在连接'}</span></button>}<button className={styles.user} onClick={()=>open('invite')}><span>{p.user.avatarUrl?<img src={assetUrl(p.user.avatarUrl)} alt=""/>:p.user.nickname?.slice(0,1)||'旅'}</span><b>{p.user.nickname||'旅人'}</b></button></div>
      </header>
      <div className={styles.pageIntro}><div><span>THE ART OF SETTING OFF</span><h1>把期待，写成一次出发。</h1></div><p><SeasonIcon size={15}/>{story.name}日手账 <i/> VOL. {story.edition}</p></div>
      <div className={styles.grid}>
        <section className={`${styles.card} ${styles.mapCard}`} aria-label="灵感地图">
          <div className={styles.mapHeading}><div><span className={styles.eyebrow}>A LITTLE WANDER / 漫游图鉴</span><h2>沿着喜欢，慢慢走。</h2></div><span className={styles.mapCity} title={discovery.label}><Compass size={14}/>{draft.city||'寻找目的地'}</span></div>
          <button className={styles.mapMotionToggle} onClick={toggleMapMotion} disabled={reducedMotion||!knownCity} aria-label={reducedMotion?'地图已遵循系统减少动态效果设置':mapMotion?'暂停地图动效':'开启地图动效'} aria-pressed={mapMotion&&!reducedMotion} title={reducedMotion?'已遵循系统减少动态效果设置':`${mapMood[season]} · 装饰动效，非实时天气`}>
            {mapMotion&&!reducedMotion?<Pause size={14}/>:<Play size={14}/>}<span>{mapMood[season]}</span>
          </button>
          <div className={styles.mapCanvas}><MapCanvas phase={p.generating?'deduction':'drafting'} selectedPoiIndex={null} onPoiSelect={()=>{}} destinationCity={draft.city} studio={knownCity?{center:knownCity.center,radius:travel.radius,color:accents[season],label:travel.modes.length > 1 ? `${travel.modes.length} 种方式` : travel.label,pins:mapPins,onPin:togglePin,disabled:locked,highlighted,generating:working}:undefined} studioMode studioAtmosphere={knownCity?{season,enabled:mapMotion&&!reducedMotion}:undefined}/></div>
          {!knownCity&&<div className={styles.mapNotice}>{discovery.loading?<LoaderCircle size={24} className={styles.searchSpinner}/>:<MapPin size={22}/>}<strong>{discovery.loading?'正在展开这一程…':draft.city?'再靠近一点，找到目的地':'下一站，想去哪里？'}</strong><p>{draft.city?discovery.note:'城市、小镇，或一处想去的风景。写下完整名称，看看附近有哪些心动的地方。'}</p><div>{draft.city&&p.user.isLoggedIn&&!discovery.loading&&<button onClick={discovery.retry}>重新查找</button>}<button onClick={()=>open('city')}>{draft.city?'修改目的地':'选择目的地'} <ArrowUpRight size={14}/></button></div></div>}
          {knownCity&&!pins.length&&!discovery.loading&&<div className={styles.emptyPlaces}><span>已找到目的地</span><p>{discovery.note}</p><button onClick={discovery.retry}>再找一次 <ArrowUpRight size={12}/></button></div>}
          <div className={styles.mapFoot}><span><i/> {discovery.loading?'正在更新当地灵感…':'点地名，收藏心动'}</span><small title={`${discovery.note}；水彩仅为建议漫游范围，并非实际边界`}>{discovery.live?'高德地点':'精选地点'} · 范围示意</small></div>
        </section>
        <section className={`${styles.card} ${styles.wishes}`} aria-labelledby="studio-wishes">
          <div className={styles.cardHeading}><h2 id="studio-wishes"><Bookmark size={17}/>旅行心愿与锁钉</h2><div><button className={styles.reviewLink} disabled={locked} onClick={()=>open('review')}><Check size={14}/>核对心愿</button><button disabled={locked} onClick={voice} aria-label={listening?'停止语音输入':'开始语音输入'}>{listening?<Pause size={16}/>:<Mic size={16}/>}</button><button onClick={()=>open('reference')} aria-label="参考喜欢的路线"><span>参考喜欢的路线</span><ArrowUpRight size={13}/></button></div></div>
          <textarea data-testid="intent-input" data-web-guide="intent" aria-label="旅行心愿" value={p.userIntent} disabled={locked} onChange={e=>p.setUserIntent(e.target.value)} placeholder="比如，晚点起床，先去都江堰，再去附近的饭店。也可以写下指定的店名。"/>
          <div className={styles.wishFoot}><div className={styles.pinChips}>{draft.pins.length?draft.pins.map(name=><button key={name} disabled={locked} onMouseEnter={()=>setHighlighted(name)} onMouseLeave={()=>setHighlighted(null)} onFocus={()=>setHighlighted(name)} onBlur={()=>setHighlighted(null)} onClick={()=>{togglePin(name);setHighlighted(null);}} aria-label={`移除${name}`}><MapPin size={12}/>{name}<X size={11}/></button>):<span>把想去的地方，轻轻钉在这里。</span>}</div><div className={styles.quick}>{['晚点起床','避开人潮','预算友好'].map(word=><button key={word} disabled={locked||p.userIntent.includes(word)} onClick={()=>p.setUserIntent(`${p.userIntent}${p.userIntent?'，':''}${word}`)}><Plus size={12}/>{word}</button>)}</div></div>
        </section>
        <section className={`${styles.card} ${styles.cover}`} aria-label="目的地与旅行安排">
          {SEASONS.map(value=><img key={value} className={styles.coverImage} data-active={value===season} src={`/studio/watercolor-v1/${value}.webp`} alt={value===season?`${story.name}日水彩山水旅程插画`:""} aria-hidden={value!==season}/>)}<div className={styles.coverShade}/>
          <div className={styles.coverTop}><span>{story.english} JOURNAL / {story.edition}</span><button onClick={()=>open('invite')}><Plus size={13}/>邀请同行</button></div>
          <div className={styles.coverTitle}><h2><span className={styles.coverDestination} title={draft.city}>{draft.city||'下一站'}</span><em>漫游手记。</em></h2><p>{story.note}</p></div>
          <div className={styles.coverBottom}><div className={styles.specs}><button disabled={locked} onClick={()=>{setCitySearch(draft.city);open('city');}} title={draft.city}><MapPin size={14}/><span>{draft.city||'目的地'}</span><ChevronDown size={12}/></button><button disabled={locked} onClick={()=>open('dates')}><CalendarDays size={14}/>{draft.days} 天{draft.date?` · ${draft.date.slice(5).replace('-','/')}`:' · 何时出发'}<ChevronDown size={12}/></button><button disabled={locked} onClick={()=>open('people')}><Users size={14}/>{draft.travelers} 人<ChevronDown size={12}/></button><button className={styles.moreOptions} disabled={locked} onClick={()=>open('options')}><SlidersHorizontal size={14}/>{draft.days>1?'节奏与住宿':'节奏与预算'}</button></div><small>四季意境 · 非目的地实景</small></div>
        </section>
        <section className={`${styles.card} ${styles.preferences}`} aria-label="出行偏好">
          <div className={styles.transport}><span className={styles.eyebrow}>02 / YOUR PACE</span><h2>出行方式 <small className={styles.multiHint}>可多选</small></h2><div className={styles.transportList}>{(Object.keys(STUDIO_TRANSPORT) as Transport[]).map(key=>{const Icon=transportIcons[key];return <button disabled={locked} aria-pressed={travel.modes.includes(key)} key={key} onClick={()=>toggleTransport(key)}><Icon size={19}/><span>{STUDIO_TRANSPORT[key].label}<small>{STUDIO_TRANSPORT[key].radius} km<span className={styles.radiusLabel}> 参考半径</span></small></span>{travel.modes.includes(key)&&<Check size={13}/>}</button>;})}</div></div>
          <div className={styles.tastes}><button className={styles.tune} disabled={locked} onClick={()=>open('weights')} aria-label="微调风格配比"><SlidersHorizontal size={13}/>微调</button><h2>遇见心头好</h2><p>最多选 3 种</p><div>{STUDIO_STYLES.map((name,i)=>{const Icon=styleIcons[i];return <button key={name} disabled={locked} aria-pressed={draft.styles.includes(name)} onClick={()=>toggleStyle(name)}><Icon size={14}/>{name}{draft.styles.includes(name)?<Check size={13}/>:<Plus size={12}/>}</button>;})}</div></div>
        </section>
        <section className={`${styles.card} ${styles.launch}`} aria-label="生成专属行程" aria-busy={working}>
          <svg className={styles.contours} viewBox="0 0 300 350" fill="none" aria-hidden="true">{Array.from({length:10},(_,i)=><path key={i} d={`M${100+i*14} -40 C${-120+i*28} 85, ${390-i*8} 140, ${110+i*18} 400`} stroke="currentColor"/>)}</svg>
          <div className={styles.postmark} aria-hidden="true"><Compass size={27} strokeWidth={1}/><span>OMNI<br/>ROUTE</span></div>
          <span className={styles.launchEdition}>{story.name} · {story.title} / {story.edition}</span><h2>{{spring:'花间启程笺',summer:'山海启程笺',autumn:'拾光启程笺',winter:'寻雪启程笺'}[season]}</h2>
          {p.generating?<div className={styles.progress}><h3>{p.error||p.timedOut?'旅程暂时停在这里':'正在为你安排这一程'}</h3><p role="status">{p.error||(p.timedOut?'等待时间较长，可以重试或修改心愿。':busyText?'已收到规划服务的回复，正在整理路线。':'已提交心愿，等待规划服务回应。')}</p><div className={styles.progressTopics}>{['寻味','动线','预算','出行提醒'].map(name=><span key={name}>{working?<LoaderCircle size={12}/>:<Pause size={12}/>} {name}</span>)}</div>{working&&<small>已等待 {p.elapsed} 秒 · 完成后自动打开行程</small>}{busyText&&<details><summary>查看规划消息</summary><p>{busyText.slice(-600)}</p></details>}</div>:<div className={styles.launchCopy}><p>启程，去{draft.city||'远方'}。</p><span>一些偏爱，一点期待。<br/>余下的，交给这段旅程。</span></div>}
          <div className={styles.launchBottom}><div className={styles.ready}><i data-online={p.connected}/><span>{p.followsHost?'心愿将同步给房主，由房主生成行程':p.connected?'已连接 · 为你兼顾吃、行、预算与提醒':'正在连接规划服务…'}</span></div>
            {p.generating?<div className={styles.retryActions}>{p.error||p.timedOut?<><button onClick={p.onRetry}>重新试一次 <ArrowRight size={16}/></button><button onClick={p.onReset}>修改心愿</button></>:<button onClick={p.onCancel}>停止等待，保留心愿</button>}</div>:<><button className={styles.generate} data-web-guide="submit-intent" disabled={p.followsHost} onClick={submit}>{p.followsHost?'等待房主生成':'生成专属行程'}<ArrowRight size={18}/></button>{p.error&&<p className={styles.error} role="alert">{p.error}</p>}</>}
          </div>
        </section>
      </div>
      <footer className={styles.footer}><span>每一趟好旅程，都从一个小小的念头开始。</span><span>MADE FOR YOUR KIND OF JOURNEY <i/> OMNIROUTE</span></footer>
    </div>
    {message&&<div className={styles.toast} role="status"><Check size={15}/>{message}</div>}
    {panel&&<div className={styles.overlay}><button className={styles.overlayDismiss} onClick={close} aria-label="关闭设置背景" tabIndex={-1}/><div ref={popover} data-panel={panel} className={styles.popover} role="dialog" aria-modal="true" aria-labelledby="studio-dialog-title"><header><h2 id="studio-dialog-title">{{city:'下一站，去哪里？',dates:'把好日子留给旅行',people:'和谁一起出发',weights:'给偏爱多一点篇幅',invite:'把期待，分享给同行的人',reference:'收藏一份旅行灵感',options:'按你的节奏出发',review:'这趟旅行，按你的时间来'}[panel]}</h2><button onClick={close} aria-label="关闭设置"><X size={18}/></button></header>
      {panel==='city'&&<><form onSubmit={e=>{e.preventDefault();chooseCity(citySearch);}}><label>目的地<input value={citySearch} onChange={e=>setCitySearch(e.target.value)} placeholder="城市、区县或具体地点，如苏州平江路" maxLength={80}/></label><p>同名地点请加上省市；偏远地区可能只有地图，没有足够的游玩地点。</p><button className={styles.confirm} type="submit" disabled={!citySearch.trim()}>去这里 <ArrowRight size={15}/></button></form><p>或从一座心动的城市开始</p><div className={styles.cityChoices}>{Object.keys(STUDIO_CITIES).filter(c=>!citySearch||c.includes(citySearch)||citySearch===draft.city).map(city=><button key={city} onClick={()=>chooseCity(city)}>{city}<ArrowUpRight size={13}/></button>)}</div></>}
      {panel==='review'&&<WishReview draft={draft} notes={p.userIntent} save={(options,notes)=>{update({options});p.setUserIntent(notes);close();setMessage('已保存，生成时会按这些要求安排');window.setTimeout(()=>setMessage(''),2600);}}/>}
      {panel==='options'&&<TripOptionsPanel days={draft.days} options={draft.options} save={options=>{update({options});close();}}/>}
      {panel==='dates' &&<><div className={styles.stepper}><span>玩几天</span><button aria-label="减少一天" disabled={draft.days<=1} onClick={()=>update({days:draft.days-1})}><Minus size={16}/></button><strong>{draft.days} 天</strong><button aria-label="增加一天" disabled={draft.days>=14} onClick={()=>update({days:draft.days+1})}><Plus size={16}/></button></div><label>出发日期 <small>可以先不决定</small><input type="date" aria-label="出发日期" value={draft.date} onChange={e=>{update({date:e.target.value});const next=seasonForDeparture(e.target.value);if(next)enterSeason(next);}}/></label><p>选择日期后，画面会跟随出发季节变化。也可以随时在右上角切换喜欢的季节。</p><button className={styles.confirm} onClick={close}>就这样安排 <Check size={15}/></button></>}
      {panel==='people'&&<><div className={styles.stepper}><span>同行人数</span><button aria-label="减少一人" disabled={draft.travelers<=1} onClick={()=>update({travelers:draft.travelers-1})}><Minus size={16}/></button><strong>{draft.travelers} 人</strong><button aria-label="增加一人" disabled={draft.travelers>=30} onClick={()=>update({travelers:draft.travelers+1})}><Plus size={16}/></button></div><div className={styles.cityChoices}>{['独行','情侣','朋友','亲子','家人'].map(party=><button key={party} aria-pressed={draft.party===party} onClick={()=>{update({party});p.onModeChange(party==='独行'?'solo':'coop');}}>{party}</button>)}</div><label>旅行安排<select value={p.activeMode} onChange={e=>p.onModeChange(e.target.value)}><option value="solo">按我的偏好</option><option value="coop">兼顾同行人的偏好</option><option value="pvp">优先考虑性价比</option></select></label><p>人数用于行程安排；在线人数来自真实房间连接。</p><button className={styles.confirm} onClick={close}>保存同行安排 <Check size={15}/></button></>}
      {panel==='weights'&&<><p>拖动调整优先程度；比例会随这次心愿一起交给规划服务。</p>{draft.styles.length?draft.styles.map(name=><label className={styles.slider} key={name}>{name}<input type="range" min="1" max="10" value={draft.weights[name]??5} onChange={e=>update({weights:{...draft.weights,[name]:Number(e.target.value)}})}/><output>{draft.weights[name]??5}</output></label>):<p>先在风格卡片选一种喜欢的体验。</p>}<button className={styles.confirm} onClick={close}>记下我的偏爱 <Check size={15}/></button></>}
      {panel==='invite'&&<><p>分享房间码，对方可以在大厅加入。每个人的心愿都会保留在各自名下。</p><div className={styles.inviteCode}><strong>{p.roomCode||'尚未加入房间'}</strong>{p.roomCode&&<button onClick={copy} aria-label="复制房间码"><Copy size={18}/></button>}</div><p>{roomOnline?`${p.members.length} 人在线`:'正在连接房间，稍后会同步在线成员'}</p>{travelers.map(m=><div className={styles.member} key={m.id}><span>{m.name.slice(0,1)}</span><div><b>{m.name}{m.id===p.user.id?'（我）':''}</b><p>{m.role} · {m.intent||'还在酝酿旅行心愿'}</p></div></div>)}{!roomOnline&&p.onReconnect&&<button className={styles.confirm} onClick={p.onReconnect}>重新连接房间</button>}</>}
      {panel==='reference'&&<ReferenceRoutePanel defaultOpen/>}
    </div></div>}
  </main>;
}
