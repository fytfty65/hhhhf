'use client';

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { RefreshCw, ArrowRight, BedDouble, ChevronLeft, ChevronRight, Compass, Flag, Footprints, Landmark, MapPin, Route, Trees, Utensils } from 'lucide-react';
import { swapLabel } from '../lib/journeyTools';
import { plannerTime, plannerCategory, plannerPhoto } from '../lib/journeyPlanner';
import type { JourneyStop } from './JourneyPlanner';
import styles from './JourneyRouteDock.module.css';

function StopArtwork({ stop, index }: { stop: JourneyStop; index: number }) {
  const src = plannerPhoto(stop.photos);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  const category = stop.is_hotel ? '住宿' : plannerCategory(stop.category || stop.type || stop.tags?.[0]);
  const Icon = /住宿|酒店|旅馆/.test(category) ? BedDouble : /寻味|餐|美食/.test(category) ? Utensils : /人文|历史|博物|文化|古迹/.test(category) ? Landmark : /风景|自然|公园/.test(category) ? Trees : /漫步/.test(category) ? Footprints : MapPin;
  return <span className={styles.artwork} aria-hidden="true">
    {src && !failed ? <img src={src} alt="" loading="lazy" onError={() => setFailed(true)}/> : <Icon size={25} strokeWidth={1.25}/>}
    <span className={styles.number}>{String(index + 1).padStart(2, '0')}</span>
  </span>;
}

export default function JourneyRouteDock({ day, stops, selectedIndex, onSelect, onSwap, busy }: {
  day: number; stops: JourneyStop[]; selectedIndex: number | null; onSelect: (index: number) => void; onSwap:(i:number)=>void; busy?:boolean;
}) {
  const track = useRef<HTMLDivElement>(null);
  const active = selectedIndex !== null && selectedIndex >= 0 && selectedIndex < stops.length ? selectedIndex : -1;
  const activeRef = useRef(active); activeRef.current = active;
  const selected = stops[active], next = stops[active + 1];
  const centerSelection = useCallback((behavior: ScrollBehavior) => {
    const container = track.current, item = container?.querySelector<HTMLElement>(`[data-stop-index="${activeRef.current}"]`);
    if (!container || !item) return;
    container.scrollTo({ left: Math.max(0, item.offsetLeft - (container.clientWidth - item.clientWidth) / 2), behavior });
  }, []);
  useEffect(() => {
    centerSelection(matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
  }, [active, day, stops.length, centerSelection]);
  useEffect(() => {
    if (!track.current) return;
    const observer = new ResizeObserver(() => centerSelection('auto'));
    observer.observe(track.current);
    return () => observer.disconnect();
  }, [centerSelection, stops.length]);
  const select = (index: number) => { if (index >= 0 && index < stops.length) onSelect(index); };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-stop-index]');
    if (!button || !['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
    event.preventDefault();
    const current = Number(button.dataset.stopIndex);
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? stops.length - 1 : Math.max(0, Math.min(stops.length - 1, current + (event.key === 'ArrowRight' ? 1 : -1)));
    select(index);
    track.current?.querySelector<HTMLButtonElement>(`[data-stop-index="${index}"]`)?.focus({preventScroll:true});
  };
  return <section className={styles.dock} aria-label="路线胶囊" data-single={stops.length <= 1}>
    <header className={styles.header}>
      <div className={styles.heading}><Route size={14} strokeWidth={1.5}/><strong>沿途停留</strong><span>第 {day} 天<i>·</i>{stops.length} 站</span></div>
      {selected&&<button className={styles.swap} disabled={busy} aria-label={swapLabel(selected)+' · '+selected.name} onClick={()=>onSwap(active)}><RefreshCw size={13}/>{swapLabel(selected)}</button>}
      {stops.length > 1 && <div className={styles.navigation}><span aria-live="polite" aria-atomic="true">{active < 0 ? '—' : String(active + 1).padStart(2,'0')}<i>/</i>{String(stops.length).padStart(2,'0')}</span><button aria-label="查看上一站" disabled={active <= 0} onClick={() => select(active - 1)}><ChevronLeft size={16}/></button><button aria-label="查看下一站" disabled={active === stops.length - 1} onClick={() => select(active + 1)}><ChevronRight size={16}/></button></div>}
    </header>
    {stops.length > 0 ? <>
      <div className={styles.track} ref={track} role="group" aria-label="当天行程地点">
        {stops.map((stop, index) => <div className={styles.item} key={`${day}-${index}-${stop.name}`}>
          <button className={styles.stop} data-stop-index={index} aria-pressed={active === index} aria-label={`在地图上查看第 ${index + 1} 站：${stop.name}`} onClick={() => select(index)} onKeyDown={onKeyDown}>
            <StopArtwork stop={stop} index={index}/>
            <span className={styles.copy}><span className={styles.meta}><span title={stop.time}>{plannerTime(stop.time)}</span><i>·</i><span>{stop.is_hotel ? '住宿' : plannerCategory(stop.category || stop.type || stop.tags?.[0])}</span></span><strong title={stop.name}>{stop.name}</strong></span>
          </button>
          {index < stops.length - 1 && <span className={styles.connector} aria-hidden="true"><ChevronRight size={13}/></span>}
        </div>)}
      </div>
      <div className={styles.leg} aria-live="polite" aria-atomic="true">
        {selected && next ? <><ArrowRight size={13}/><span>下一站<strong title={next.name}>{next.name}</strong></span><small title={selected.transport || '出行方式待确认'}>{selected.transport?.trim() || '出行方式待确认'}</small></> : selected ? <><Flag size={12}/><span title={selected.stay_note}>{selected.stay_note || (stops.length === 1 ? '今天，只为这一站停留。' : '今日最后一站，慢慢收尾。')}</span></> : <><Compass size={13}/><span>点选一站，在地图上看看。</span></>}
      </div>
    </> : <div className={styles.empty}><Compass size={24} strokeWidth={1}/><span>这一天还没有安排地点</span></div>}
  </section>;
}
