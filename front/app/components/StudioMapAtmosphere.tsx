'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Season } from '../lib/season';
import styles from './StudioMapAtmosphere.module.css';

export type StudioAtmosphere = { season: Season; enabled: boolean };
const counts = { spring: 7, summer: 0, autumn: 5, winter: 22 };
const particles = Array.from({ length: 22 }, (_, index) => ({
  '--x': `${index % 2 ? 90 + index % 9 : index % 11}%`,
  '--y': `${(index * 17 + 11) % 83}%`,
  '--size': `${1.4 + index % 5 * .7}px`,
  '--duration': `${22 + index % 7 * 2.3}s`,
  '--delay': `${-index * 3.7}s`,
  '--drift': `${(index % 2 ? 1 : -1) * (24 + index % 5 * 9)}px`,
} as CSSProperties));

/** Decorative, local to the map; never an indication of live weather. */
export default function StudioMapAtmosphere({ map, season, enabled }: StudioAtmosphere & { map: MapLibreMap }) {
  const host = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [inView, setInView] = useState(false);
  const [moving, setMoving] = useState(false);

  useEffect(() => {
    const visibility = () => setVisible(!document.hidden);
    const moveStart = () => setMoving(true);
    const moveEnd = () => setMoving(false);
    visibility();
    setMoving(map.isMoving());
    document.addEventListener('visibilitychange', visibility);
    map.on('movestart', moveStart);
    map.on('moveend', moveEnd);
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting));
    if (host.current) observer.observe(host.current);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', visibility);
      map.off('movestart', moveStart);
      map.off('moveend', moveEnd);
    };
  }, [map]);

  // A portal places the effects between the base map and the clickable labels.
  return createPortal(<div ref={host} className={styles.atmosphere} data-season={season}
    data-enabled={enabled} data-playing={enabled && visible && inView && !moving}
    data-testid="studio-map-atmosphere" aria-hidden="true">
    <div className={styles.edgeLight}/>
    {season === 'summer' && <svg className={styles.bamboo} viewBox="0 0 260 260" fill="currentColor">
      <path d="M258 0Q167 79 89 214" fill="none" stroke="currentColor" strokeWidth="2"/>
      {[0,1,2,3,4,5,6].map(i=><g key={i} transform={`translate(${235-i*20} ${20+i*25}) rotate(${-22+i*5})`}>
        <path d="M0 0Q-56-42-91-15Q-40 7 0 0M-8 12Q-30 72-66 76Q-60 26-8 12M4-5Q38-34 49-77Q5-46 4-5"/>
      </g>)}
    </svg>}
    <div key={season} className={styles.particles}>
      {particles.slice(0, counts[season]).map((style, index) => <span key={index} style={style}/>)}
    </div>
  </div>, map.getCanvasContainer());
}
