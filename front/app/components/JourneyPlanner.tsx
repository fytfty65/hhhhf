'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { ArrowLeft, BedDouble, Bookmark, ChevronLeft, ChevronRight, Check, CheckCheck, Compass, Flower2, Globe2, Leaf, LoaderCircle, MoreHorizontal, Navigation, RefreshCw, Share2, Snowflake, Sun, Users, Wallet, X } from 'lucide-react';
import type { RoutePoint, SafetyInfo } from '../InteractiveAmapComponent';
import type { RoomMember } from '../types';
import type { RoomComment } from '../lib/stores/roomCollaboration';
import { useJourneySeason } from './JourneySeasonProvider';
import JourneyRouteCard from './JourneyRouteCard';
import JourneyRouteDock from './JourneyRouteDock';
import { legSummary, plannerTime, travelerName, plannerCost, plannerPhoto, plannerCategory } from '../lib/journeyPlanner';
import styles from './JourneyPlanner.module.css';

const JourneyMap = dynamic(() => import('../InteractiveAmapComponent'), { ssr: false, loading: () => <div className={styles.mapLoading}>正在铺开这段旅程…</div> });
type View = 'split' | 'theater' | 'roadbook';
type Tab = 'route' | 'budget' | 'people' | 'tips';
export type JourneyStop = RoutePoint & { type?: string; duration?: string; rating?: number; address?: string };
export interface JourneyPlannerProps {
  city: string; routes: JourneyStop[]; days: number[]; activeDayIndex: number;
  selectedIndex: number | null; onSelect: (index: number) => void; onDay: (index: number) => void;
  actualPath?: [number, number][]; weather?: { condition?: string; temperature?: string | number; temp?: string | number }; safety?: SafetyInfo; traffic?: Record<string, unknown>;
  budgetTotal: number | null; members: RoomMember[]; roomCode: string; connected: boolean;
  comments: RoomComment[]; suggestions?: ReactNode; onComment?: (name: string, text: string, day?: number) => boolean;
  onSave: () => Promise<boolean>; onShare: () => void; onBudget: () => void; onBack: () => void; onTools: () => void; onReset: () => void;
  onSwap: (name: string) => void; onVisited: (name: string) => void; visited: Set<string>;
  error?: string | null; busy?: boolean; preview?: boolean; followControl?: ReactNode;
}

function Photo({ src, name, className = '' }: { src?: string; name: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) return null;
  return <div className={`${styles.photo} ${className}`}><img src={src} alt={name} loading="lazy" onError={() => setFailed(true)} /></div>;
}

function DayPicker({ days, active, onChange }: { days: number[]; active: number; onChange: (index: number) => void }) {
  const track = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = track.current;
    if (!strip) return;
    const center = () => {
      const selected = strip.querySelector<HTMLElement>('[aria-pressed=true]');
      if (selected) strip.scrollLeft = selected.offsetLeft - (strip.clientWidth - selected.offsetWidth) / 2;
    };
    center();
    const observer = new ResizeObserver(center);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [active, days.length]);
  return <div className={styles.dayPicker} role="group" aria-label="选择行程日期">
    {days.length > 1 && <button disabled={active <= 0} aria-label="前一天" onClick={() => onChange(active - 1)}><ChevronLeft size={16}/></button>}
    <div className={styles.days} ref={track}>
      {days.map((day, i) => <button key={day} onClick={() => onChange(i)} aria-pressed={i === active} aria-label={`第 ${day} 天`}>
        {i === active || days.length <= 3 ? `第 ${day} 天` : String(day).padStart(2, '0')}
      </button>)}
    </div>
    {days.length > 1 && <button disabled={active >= days.length - 1} aria-label="后一天" onClick={() => onChange(active + 1)}><ChevronRight size={16}/></button>}
  </div>;
}

function DayStart({ first }: { first: JourneyStop }) {
  const leg = first.arrival_leg;
  if (!leg && !first.schedule_note) return null;
  return <div className={styles.dayStart}>
    {leg && <>
      <span><Navigation size={14}/>{leg.from_hotel ? '从昨晚的住处出发' : '从昨天的末站估算'}</span>
      <div className={styles.transferTimes}>
        <time>{leg.depart || '待定'}</time><strong>{leg.origin}</strong>
        <time>{leg.arrive || '待定'}</time><strong>{first.name}</strong>
      </div>
      <small>{legSummary(leg)}</small>
    </>}
    {first.schedule_note && <p>{first.schedule_note}</p>}
  </div>;
}

export default function JourneyPlanner(p: JourneyPlannerProps) {
  const { season, enterSeason, story } = useJourneySeason();
  const [view, setView] = useState<View>('split');
  const [tab, setTab] = useState<Tab>('route');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [notice, setNotice] = useState('');
  const [comment, setComment] = useState('');
  const [globe, setGlobe] = useState(0);
  const [shareOpen, setShareOpen] = useState(false);
  const [coverFailed, setCoverFailed] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const day = p.days[p.activeDayIndex] ?? 1;
  const stops = p.routes.filter(r => (Number(r.day) || 1) === day);
  const selected = p.selectedIndex == null ? null : stops[p.selectedIndex];
  const cover = p.routes.map(r => plannerPhoto(r.photos)).find(Boolean);
  const title = `${p.city || '我的旅程'}，慢慢走。`;
  const weather = [p.weather?.condition, p.weather?.temperature ?? p.weather?.temp].filter(v => v !== undefined && v !== '').join(' · ');
  const cost = p.budgetTotal === null ? '待估算' : `¥${p.budgetTotal.toLocaleString('zh-CN', { maximumFractionDigits: 0 })}`;
  useEffect(() => {
    try { const stored = localStorage.getItem('omni_planner_view'); if (stored === 'split' || stored === 'theater' || stored === 'roadbook') setView(stored); } catch { /* Browsing without storage is supported. */ }
  }, []);
  useEffect(() => { setSaved(false); }, [p.routes]);
  useEffect(() => setCoverFailed(false), [cover]);
  useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }); }, [tab]);
  useEffect(() => {
    const container = scrollRef.current;
    const item = container?.querySelector<HTMLElement>('[data-selected="true"]');
    if (!container || !item) return;
    if (p.selectedIndex === 0) { container.scrollTop = 0; return; }
    if (item.offsetTop < container.scrollTop || item.offsetTop + item.offsetHeight > container.scrollTop + container.clientHeight) container.scrollTo({ top: Math.max(0, item.offsetTop - 20), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [p.selectedIndex, p.activeDayIndex, view, tab]);
  const changeView = (next: View) => { setView(next); setShareOpen(false); try { localStorage.setItem('omni_planner_view', next); } catch { /* Optional preference. */ } };
  const save = async () => { if (saving) return; setSaving(true); setNotice(''); try { const ok = await p.onSave(); setSaved(ok); setNotice(ok ? '已保存到「我的行程」' : '暂时没能保存，请稍后重试。'); } catch { setNotice('暂时没能保存，请检查网络后重试。'); } finally { setSaving(false); } };
  const sendComment = () => {
    if (!selected || !comment.trim()) return;
    const ok = p.onComment?.(selected.name, comment.trim(), day);
    setNotice(ok ? '建议已发送，同行伙伴可以看到了。' : '建议未发送，请确认房间已连接后重试。');
    if (ok) setComment('');
  };
  const tabs: [Tab, string][] = [['route', '每天怎么玩'], ['budget', '费用'], ['people', '一起商量'], ['tips', '出行提醒']];
  const dayPicker = <DayPicker days={p.days} active={p.activeDayIndex}
    onChange={i => { p.onDay(i); p.onSelect(0); scrollRef.current?.scrollTo({ top: 0 }); }} />;
  const arrival = stops[0]?.arrival_leg;
  const stay = stops.findIndex(stop => stop.is_hotel || stop.stay_note);
  const jumpToStay = () => {
    p.onSelect(stay);
    requestAnimationFrame(() => {
      const body = scrollRef.current;
      if (!body) return;
      if (view === 'roadbook') body.querySelector('[data-stay]')?.scrollIntoView({ block: 'center' });
      else body.scrollTo({ top: body.scrollHeight });
    });
  };
  const roomRateUnknown = p.routes.some(s => s.is_hotel && plannerCost(s.cost || s.cost_estimate) === '费用待确认');
  const coverBlock = <div className={styles.cover}>
    <img src={cover && !coverFailed ? cover : `/hero/v5/${season}.webp`} alt={cover && !coverFailed ? `${p.city}行程中的地点` : '四季旅程插画'} onError={() => setCoverFailed(true)} />
    <div className={styles.coverShade} /><div className={styles.coverCopy}><p>THE JOURNEY JOURNAL <span> / {story.english}</span></p><h1>{title}</h1><div>{p.days.length} 天旅程 <i /> {p.routes.length} 处停留 <i /> {story.title}</div></div>
    <span className={styles.coverCaption}>{cover && !coverFailed ? '行程地点照片' : '四季意境插画'}</span>
  </div>;
  const timeline = <ol className={styles.timeline}>{stops.map((stop, index) => <li key={`${day}-${index}-${stop.name}`} data-selected={p.selectedIndex === index}>
    <button className={styles.stopButton} onClick={() => p.onSelect(index)} aria-pressed={p.selectedIndex === index}>
      <span className={styles.stopNumber}>{p.visited.has(stop.name) ? <Check size={15} /> : String(index + 1).padStart(2, '0')}</span>
      <span className={styles.stopCopy}><span className={styles.stopTime}>{plannerTime(stop.time)}<span>{stop.is_hotel ? '住宿' : plannerCategory(stop.category || stop.type || stop.tags?.[0])}</span></span><strong>{stop.name}</strong><span className={styles.stopMeta}>{plannerCost(stop.cost || stop.cost_estimate)}{stop.rating && Number.isFinite(Number(stop.rating)) ? ` · 评分 ${stop.rating}` : ''}</span></span>
      <Photo src={plannerPhoto(stop.photos)} name={stop.name} />
    </button>
    {stop.stay_note && <div className={styles.stayNote} data-stay><BedDouble size={15}/><span>{stop.stay_note}
      {!stop.is_hotel && <a target="_blank" rel="noopener noreferrer" href={`https://www.amap.com/search?query=${encodeURIComponent(p.city + ' ' + stop.name + ' 附近酒店')}`}>在高德查找住宿</a>}
    </span></div>}
    {p.selectedIndex === index && <div className={styles.stopDetails}>{(stop.desc || !stop.is_hotel) && <p>{stop.desc || '出发前记得确认开放时间。'}</p>}<div className={styles.stopActions}><button disabled={p.busy} onClick={() => p.onSwap(stop.name)}><RefreshCw size={14} />换个地方</button><button onClick={() => p.onVisited(stop.name)}><CheckCheck size={14} />{p.visited.has(stop.name) ? '已去过' : '标记去过'}</button><button onClick={() => setTab('people')}><Users size={14} />提建议</button></div></div>}
    {index < stops.length - 1 && <div className={styles.transport}><span /><Navigation size={12} />{stop.transport || '交通方式待确认'}</div>}
  </li>)}</ol>;
  const budget = <div className={styles.tabContent}><p className={styles.kicker}>让每一笔花费，心里有数</p><h2>这趟旅行，预计花费</h2><strong className={styles.bigCost}>{cost}</strong><p>这是全程预估费用，请在预订前确认实际价格。{roomRateUnknown && '部分住宿尚未查到房价，请预留住宿费用。'}</p><div className={styles.costList}>{stops.map((s, i) => <div key={i}><span>{s.name}</span><b>{plannerCost(s.cost || s.cost_estimate)}</b></div>)}</div><button className={styles.primary} onClick={p.onBudget}><Wallet size={16} />打开账本，记录实际花费</button></div>;
  const people = <div className={styles.tabContent}><p className={styles.kicker}>好旅程，一起决定</p><h2>{p.roomCode ? '和同行伙伴商量' : '给旅程多一点想法'}</h2><div className={styles.memberList}>{p.members.map((m, i) => {
    const name = travelerName(m.name, `同行伙伴 ${i + 1}`);
    return <span key={m.id}><i>{Array.from(name)[0]}</i>{name}</span>;
  })}</div><p>{p.roomCode ? `房间 ${p.roomCode} · ${p.connected ? '已连接，建议会同步给同行伙伴' : '连接未就绪，请稍后发送建议'}` : '目前是个人行程。返回大厅创建同行房间后，就能邀请伙伴一起讨论。'}</p>{p.followControl}<label htmlFor="planner-suggestion-stop">想聊哪个地方？</label><select id="planner-suggestion-stop" value={p.selectedIndex ?? ''} onChange={e => p.onSelect(Number(e.target.value))}><option value="" disabled>选择一个地方</option>{stops.map((s, i) => <option key={i} value={i}>{s.name}</option>)}</select><label htmlFor="planner-suggestion">你的想法</label><textarea id="planner-suggestion" value={comment} maxLength={500} onChange={e => setComment(e.target.value)} placeholder="比如：想在这里多待半小时，或者换一家餐厅。" rows={4} /><button className={styles.primary} onClick={sendComment} disabled={!p.connected || !p.onComment || !selected || !comment.trim()}>发送给同行伙伴</button>{p.suggestions}<div className={styles.discussion}>{p.comments.map(c => <article key={c.id}><small>{travelerName(c.user_name)} · {c.node_name}</small><p>{c.text}</p><span>{c.status === 'adopted' ? '已采纳' : c.status === 'dismissed' ? '暂不采用' : '待讨论'}</span></article>)}</div></div>;
  const tips = <div className={styles.tabContent}><p className={styles.kicker}>出发之前，留意这些</p><h2>把旅程照顾周全</h2><article className={styles.tip}><Sun size={20} /><div><h3>当地天气</h3><p>{weather || '暂未获取天气，请在出发前查看最新预报。'}</p></div></article><article className={styles.tip}><Compass size={20} /><div><h3>出行提醒</h3><p>{p.safety?.safety_advice || '暂未获取可靠的目的地风险信息，请以当地官方通知为准。'}</p>{p.safety?.is_estimated && <small>当前为估算信息，出发前请再次确认。</small>}</div></article>{p.safety?.active_alerts?.map((a, i) => <article key={i} className={styles.tip}><div><h3>{a.title}</h3><p>{a.detail}</p></div></article>)}<button className={styles.secondary} onClick={() => setGlobe(v => v + 1)}><Globe2 size={16} />在地球上看目的地</button></div>;
  const journal = <section className={styles.journal} aria-label="行程手记">{coverBlock}<nav className={styles.tabs} aria-label="行程内容">{tabs.map(([id, label]) => <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>)}</nav>{(tab === 'route' || tab === 'budget') && dayPicker}<div ref={scrollRef} className={styles.journalBody}>{tab === 'route' ? stops.length ? <><div className={styles.dayHeading}><span>第 {day} 天 · {stops.length} 站</span>
      {stay >= 0 && <button className={styles.stayLink} onClick={jumpToStay}><BedDouble size={14}/>{stops[stay].is_hotel ? '今晚住哪儿' : '住宿待确认'}</button>}
      <button onClick={p.onReset}>调整旅行想法</button></div><DayStart first={stops[0]}/>{timeline}</> : <div className={styles.tabContent}><h2>这一天，留给新的发现</h2><p>这一天还缺少合适的地点，{day !== p.days.at(-1) ? '当晚住宿也需要确认，' : ''}请调整想法后重新规划。</p><button className={styles.primary} onClick={p.onReset}>继续规划</button></div> : tab === 'budget' ? budget : tab === 'people' ? people : tips}</div><footer className={styles.journalFooter}><div><span>全程预估</span><strong>{cost}</strong></div><button onClick={() => setTab('tips')}><Sun size={15} />{weather || '查看出行提醒'}</button></footer></section>;
  return <main className={styles.planner} data-view={view} data-season={season} data-testid="journey-planner">
    <div className={styles.mapCanvas}><JourneyMap destinationCity={p.city} phase="decision" selectedPoiIndex={p.selectedIndex} onPoiSelect={p.onSelect} luoyangRoute={stops} allRoute={p.routes} activeDay={day} actualPath={p.days.length === 1 ? p.actualPath : []} safetyInfo={p.safety} weatherInfo={p.weather} trafficInfo={p.traffic} editorial={{ view, season, globeRequest: globe }} /></div>
    <div className={styles.paperWash} />
    <header className={styles.header}><div className={styles.brandIsland}><button onClick={p.onBack} aria-label="返回大厅"><ArrowLeft size={18} /></button><span className={styles.brandMark}><Compass size={21} strokeWidth={1.3} /></span><span className={styles.brand}>OmniRoute<small>把日子，过成旅程</small></span></div><nav className={styles.viewSwitch} aria-label="行程视图">{([['split', '边看边排'], ['theater', '看完整地图'], ['roadbook', '阅读行程']] as const).map(([id, label]) => <button key={id} onClick={() => changeView(id)} aria-pressed={view === id}>{label}</button>)}</nav><div className={styles.headerActions}><button className={styles.iconButton} onClick={() => setGlobe(v => v + 1)} aria-label="在地球上看目的地"><Globe2 size={19} /></button><button className={styles.iconButton} onClick={p.onTools} aria-label="更多行程工具"><MoreHorizontal size={20} /></button><button className={styles.primary} disabled={saving} onClick={save} data-testid="save-trip">{saving ? <LoaderCircle className={styles.spin} size={16} /> : saved ? <Check size={16} /> : <Bookmark size={16} />}{saving ? '保存中' : saved ? '已保存' : '保存行程'}</button><div className={styles.shareWrap}><button className={styles.iconButton} aria-label="分享与导出" aria-expanded={shareOpen} onClick={() => setShareOpen(v => !v)}><Share2 size={18} /></button>{shareOpen && <div className={styles.shareMenu}><strong>把旅程留在身边</strong><p>生成第 {day} 天的分享海报。</p><button className={styles.secondary} onClick={() => { p.onShare(); setShareOpen(false); }}>生成今日海报</button></div>}</div></div></header>
    {view !== 'theater' && <div className={styles.content}>{journal}{view === 'roadbook' && <aside className={styles.aside}><JourneyRouteCard city={p.city} day={day} stops={stops} selectedIndex={p.selectedIndex} onSelect={p.onSelect} onOpenMap={() => changeView('theater')} /><section><p className={styles.kicker}>TRAVEL TOGETHER</p><h2>旅途，有人同行</h2><p>{p.members.length ? `${p.members.length} 位伙伴参与这段旅程` : '一个人出发，也很精彩。'}</p><button className={styles.secondary} onClick={() => setTab('people')}><Users size={16} />{p.roomCode ? '和伙伴商量' : '查看同行说明'}</button></section><section className={styles.asideBudget}><Wallet size={20} /><p>全程预估花费</p><strong>{cost}</strong><span>从预算开始，安心出发。</span><button onClick={() => setTab('budget')}>查看费用明细</button></section><p className={styles.marginNote}>计划之外，<br />也许正是旅行的意义。</p></aside>}</div>}
    {view === 'theater' && <><div className={styles.mapTitle}><div className={styles.mapHeading}><h1>{p.city || '我的旅程'}</h1><span>{story.title} · {day} / {p.days.length} 天</span></div>
      {dayPicker}
      {arrival && <div className={styles.mapDeparture}><Navigation size={13}/><span>{arrival.depart} 从{arrival.origin}出发 · {legSummary(arrival)}</span></div>}</div><JourneyRouteDock day={day} stops={stops} selectedIndex={p.selectedIndex} onSelect={p.onSelect}/></>}
    <footer className={styles.bottomBar}><div className={styles.seasons} role="group" aria-label="四季主题">{([['spring', '春', Flower2], ['summer', '夏', Sun], ['autumn', '秋', Leaf], ['winter', '冬', Snowflake]] as const).map(([id, name, Icon]) => <button key={id} aria-pressed={season === id} aria-label={`${name}季主题`} onClick={() => enterSeason(id)}><Icon size={15} />{name}</button>)}</div><p>{p.preview ? '预览示例' : '你的旅行手记 · 每一种出发都值得期待'}</p><span>{story.english} / {story.edition}</span></footer>
    {(notice || p.error) && <div className={styles.notice} role="status"><span>{notice || p.error}</span>{notice && <button onClick={() => setNotice('')} aria-label="关闭提示"><X size={16} /></button>}</div>}
  </main>;
}
