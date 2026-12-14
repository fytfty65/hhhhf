'use client';

import { useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';
import { ArrowRight, ArrowUpRight, Compass, Map, MapPin } from 'lucide-react';
import { validLngLat } from '../lib/mapTiles';
import { plannerTime, plannerCategory } from '../lib/journeyPlanner';
import { useJourneySeason } from './JourneySeasonProvider';
import type { RoutePoint } from './reliefGlobeData';
import styles from './JourneyRouteCard.module.css';

const RouteMap = dynamic(() => import('./ReliefRouteMap'), { ssr: false, loading: () => <div className={styles.loading}>正在铺开今日地图…</div> });
type Stop = RoutePoint & { type?: string; category?: string; is_hotel?: boolean };
type Props = {
  city: string;
  day: number;
  stops: Stop[];
  selectedIndex: number | null;
  onSelect: (index: number) => void;
  onOpenMap: () => void;
};

export default function JourneyRouteCard({ city, day, stops, selectedIndex, onSelect, onOpenMap }: Props) {
  const { season } = useJourneySeason();
  const list = useRef<HTMLOListElement>(null);
  const active = selectedIndex !== null && selectedIndex >= 0 && selectedIndex < stops.length ? selectedIndex : 0;
  const center = stops.find(stop => validLngLat(stop.lnglat))?.lnglat;
  useEffect(() => {
    const parent = list.current, row = parent?.children[active] as HTMLElement | undefined;
    if (!parent || !row) return;
    const top = row.offsetTop - parent.offsetTop;
    if (top < parent.scrollTop) parent.scrollTop = top;
    else if (top + row.offsetHeight > parent.scrollTop + parent.clientHeight) parent.scrollTop = top + row.offsetHeight - parent.clientHeight;
  }, [active, day]);

  return <section className={styles.card} aria-label={`第 ${day} 天的路线概览`}>
    <header className={styles.heading}>
      <div className={styles.eyebrow}><span><Compass size={13} strokeWidth={1.5} />今日路线</span><span>第 {String(day).padStart(2, '0')} 天</span></div>
      <div className={styles.destination}><h2>{city || '我的旅程'}</h2><ArrowUpRight size={26} strokeWidth={1} aria-hidden="true" /></div>
      <p>{stops.length ? `${stops.length} 处停留，一段好时光。` : '下一站，等你安排。'}</p>
    </header>
    {stops.length > 0 ? <>
      <div className={styles.map}>
        {center ? <RouteMap stops={stops} selectedIndex={active} onSelect={onSelect} season={season} expanded={false} overview center={center} /> : <div className={styles.noMap}><MapPin size={24} strokeWidth={1}/><span>地点位置待确认</span></div>}
      </div>
      <div className={styles.listHeading}><span>沿途停留</span><small>点选查看详情</small></div>
      <ol className={styles.stops} ref={list}>
        {stops.map((stop, index) => <li key={`${day}-${index}`}><button className={styles.stop} onClick={() => onSelect(index)} aria-pressed={index === active} aria-label={`查看第 ${index + 1} 站：${stop.name}`}>
          <span className={styles.number}>{String(index + 1).padStart(2, '0')}</span>
          <span className={styles.copy}><strong title={stop.name}>{stop.name}</strong><small>{plannerTime(stop.time)}<i>·</i>{stop.is_hotel ? '住宿' : plannerCategory(stop.category || stop.type || stop.tags?.[0])}{!validLngLat(stop.lnglat) ? ' · 位置待确认' : ''}</small></span>
          <ArrowRight className={styles.activeArrow} size={14} aria-hidden="true"/>
        </button></li>)}
      </ol>
    </> : <div className={styles.empty}><Map size={30} strokeWidth={1}/><strong>把想去的地方，串成一天</strong><p>添加地点后，就能在这里查看路线。</p></div>}
    <footer className={styles.footer}><button className={styles.openMap} onClick={onOpenMap}><Map size={15} strokeWidth={1.5}/><span>展开当天地图</span><ArrowUpRight size={17} strokeWidth={1.5}/></button></footer>
  </section>;
}
