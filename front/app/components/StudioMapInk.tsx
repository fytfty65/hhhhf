'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Plus } from 'lucide-react';
import type { Map } from 'maplibre-gl';
import type { StudioMapOptions } from './useStudioMap';
import { gcjToWgs, inspirationOutline, roundedOutline, mapScale } from '../lib/studioCartography';
import styles from './StudioMapInk.module.css';

export default function StudioMapInk({ map, options, vector }: { map: Map; options: StudioMapOptions; vector: boolean }) {
  const uid = useId().replaceAll(':', '').replaceAll('«', '').replaceAll('»', '');
  const [revision, setRevision] = useState(0);
  const [hovered, setHovered] = useState<string | null>(null);
  const key = JSON.stringify(options.pins);
  const areas = useMemo(() => options.pins.map(pin => ({ pin, outline: inspirationOutline(pin, options.pins) })), [key]);
  useEffect(() => {
    let frame = 0;
    const update = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; setRevision(n => n+1); }); };
    map.on('move', update); map.on('resize', update); update();
    return () => { cancelAnimationFrame(frame); map.off('move', update); map.off('resize', update); };
  }, [map]);
  // Project real coordinates on every camera change, including zoom and resize.
  const layout = useMemo(() => {
    const width = map.getContainer().clientWidth, height = map.getContainer().clientHeight;
    const project = (p: [number, number]) => map.project(vector ? gcjToWgs(p) : p);
    const placed: { x: number; y: number; w: number; h: number }[] = [];
    const compact = map.getZoom() < 11.2;
    const zones = areas.map(({ pin, outline }) => {
      const center = project(pin.lnglat), points = outline.map(project);
      const w = Math.min(width-28,pin.name.length*(width < 480 ? 15 : 20)+38), h = pin.selected && !compact ? 55 : 38;
      let x = center.x, y = center.y;
      const choices = [0, -42, 42, -84, 84, -126, 126].flatMap(dy => [0, -45, 45].map(dx=>({x:Math.max(w/2+10,Math.min(width-w/2-10,center.x+dx)),y:Math.max(126,Math.min(height-85,center.y+dy))}))).sort((a,b)=>Math.hypot(a.x-center.x,a.y-center.y)-Math.hypot(b.x-center.x,b.y-center.y));
      const best = choices.find(c => !placed.some(p => Math.abs(c.x-p.x) < (w+p.w)/2+4 && Math.abs(c.y-p.y) < (h+p.h)/2+3));
      if (best) { x = best.x; y = best.y; }
      const visible = center.x > 8 && center.x < width-8 && center.y > 100 && center.y < height-64;
      if (visible) { x = Math.max(w/2+10, Math.min(width-w/2-10, x)); placed.push({x,y,w,h}); }
      return { pin, center, x, y, visible, path: roundedOutline(points), extent: Math.max(...points.map(p => Math.hypot(p.x-center.x,p.y-center.y))) };
    });
    const metresPerPixel = 156543.03392*Math.cos(map.getCenter().lat*Math.PI/180)/2**map.getZoom()/2;
    return { zones, compact, scale: mapScale(metresPerPixel) };
  }, [map, areas, vector, revision]);
  const host = map.getCanvasContainer();
  return <>
    {createPortal(<svg className={styles.ink} aria-hidden="true" data-compact={layout.compact}>
      <defs>
        <pattern id={`${uid}-hatch`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" stroke="currentColor" strokeWidth=".6" opacity=".27"/></pattern>
        <filter id={`${uid}-wash`} x="-25%" y="-25%" width="150%" height="150%" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency=".045 .065" numOctaves="3" seed="8" result="noise"/>
          <feDisplacementMap in="SourceGraphic" in2="noise" scale="17" xChannelSelector="R" yChannelSelector="G" result="bleed"/>
          <feColorMatrix in="noise" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .65 .35" result="grain"/>
          <feComposite in="bleed" in2="grain" operator="in"/>
        </filter>
        <radialGradient id={`${uid}-pigment`}><stop offset="0" stopColor="currentColor" stopOpacity=".22"/><stop offset=".58" stopColor="currentColor" stopOpacity=".26"/><stop offset=".86" stopColor="currentColor" stopOpacity=".19"/><stop offset="1" stopColor="currentColor" stopOpacity="0"/></radialGradient>
      </defs>
      {options.generating&&<path className={styles.planningArc} d={layout.zones.filter(z=>z.pin.selected).map((z,i,all)=>i===0?`M${z.center.x},${z.center.y}`:`Q${(all[i-1].center.x+z.center.x)/2+25},${(all[i-1].center.y+z.center.y)/2} ${z.center.x},${z.center.y}`).join(' ')}/>}
      {layout.zones.map(({pin,center,path,extent},i) => <g key={pin.name} className={styles.zone} data-name={pin.name} data-selected={Boolean(pin.selected)} data-highlighted={hovered===pin.name || options.highlighted===pin.name}>
        <defs><clipPath id={`${uid}-clip-${i}`}><path d={path}/></clipPath></defs>
        <path className={styles.zoneBase} d={path}/>
        {pin.style==='自然风光'&&!pin.selected&&<path className={styles.hatch} d={path} fill={`url(#${uid}-hatch)`}/>}
        <g clipPath={`url(#${uid}-clip-${i})`}>
          <g className={styles.pigment} data-selected={Boolean(pin.selected)} filter={`url(#${uid}-wash)`}>
            <path d={path} fill="currentColor" opacity=".29" transform={`translate(${center.x*.08} ${center.y*.08}) scale(.92)`}/>
            <ellipse cx={center.x} cy={center.y} rx={extent*1.05} ry={extent*.92} fill={`url(#${uid}-pigment)`}/>
            <ellipse cx={center.x-extent*.25} cy={center.y+extent*.3} rx={extent*.65} ry={extent*.7} fill={`url(#${uid}-pigment)`}/>
            <ellipse cx={center.x+extent*.32} cy={center.y-extent*.25} rx={extent*.66} ry={extent*.75} fill={`url(#${uid}-pigment)`}/>
            <ellipse cx={center.x-extent*.5} cy={center.y-extent*.32} rx={extent*.5} ry={extent*.4} fill={`url(#${uid}-pigment)`}/>
          </g>
        </g>
        <path className={styles.boundary} d={path}/>
      </g>)}
    </svg>,host)}
    {createPortal(<div className={styles.labels} data-compact={layout.compact}>
      {layout.zones.map(({pin,x,y,visible}) => <button key={pin.name} type="button" className={styles.place} data-selected={Boolean(pin.selected)} data-name={pin.name}
        style={{left:x,top:y,visibility:visible?'visible':'hidden'}} disabled={options.disabled}
        aria-label={`${pin.selected?'取消':'收藏'}${pin.name}`} aria-pressed={Boolean(pin.selected)}
        title={`${pin.note} · 水彩为漫游灵感范围，并非实际边界`}
        onMouseDown={e=>e.stopPropagation()} onTouchStart={e=>e.stopPropagation()}
        onMouseEnter={()=>setHovered(pin.name)} onMouseLeave={()=>setHovered(null)} onFocus={()=>setHovered(pin.name)} onBlur={()=>setHovered(null)}
        onClick={()=>options.onPin(pin.name)}>
        <span><strong>{pin.name}</strong>{pin.selected?<Check size={17}/>:<Plus size={16}/>}</span>
        <small>{pin.note}{pin.companions?.length?` · ${pin.companions.length} 位同行也想去`:''}</small>
      </button>)}
    </div>,host)}
    {createPortal(<div className={styles.scale} style={{width:layout.scale.width}} aria-label={`地图比例尺 ${layout.scale.label}`}><span>0</span><span>{layout.scale.label}</span><i/></div>,host)}
  </>;
}
