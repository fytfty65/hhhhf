'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { LocateFixed, Minus, Plus, MapPin, RefreshCw } from 'lucide-react';
import { AMAP_NORMAL_TILES, AMAP_ATTRIBUTION, ESRI_STREET_TILES, ESRI_ATTRIBUTION, validLngLat } from '../lib/mapTiles';
import { GLOBE_SEASONS, routeLineFeatures, clusterRoutePins } from '../lib/globeSeason';
import type { Season } from '../lib/season';
import type { RoutePoint } from './reliefGlobeData';
import styles from './ReliefGlobe.module.css';

export default function ReliefRouteMap({ stops, selectedIndex, onSelect, season, expanded, center, overview = false }: {
  stops: RoutePoint[]; selectedIndex: number; onSelect: (index: number) => void;
  season: Season; expanded: boolean; center: [number, number]; overview?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null), mapRef = useRef<maplibregl.Map | null>(null);
  const markers = useRef<{ marker: maplibregl.Marker; el: HTMLButtonElement; index: number }[]>([]);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const latest = useRef({ stops, center, expanded, season, selectedIndex, overview });
  latest.current = { stops, center, expanded, season, selectedIndex, overview };
  const [loadedMap, setLoadedMap] = useState<maplibregl.Map | null>(null), [status, setStatus] = useState('正在铺开街道地图…'), [generation, setGeneration] = useState(0);
  const fit = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const { stops, center, expanded, overview } = latest.current;
    const points = stops.filter(p => validLngLat(p.lnglat));
    if (points.length < 2) { map.jumpTo({ center: points[0]?.lnglat ?? center, zoom: points.length ? 13 : 10 }); return; }
    const bounds = new maplibregl.LngLatBounds();
    const origin = Number(points[0].lnglat[0]);
    points.forEach(p => bounds.extend([origin + ((Number(p.lnglat[0]) - origin + 540) % 360 - 180), Number(p.lnglat[1])]));
    const wide = expanded && (host.current?.clientWidth ?? 0) > 760;
    map.fitBounds(bounds, { padding:overview ? {top:32,right:30,bottom:38,left:30} : {top:65,right:wide ? 110 : 55,bottom:expanded ? 65 : 95,left:wide ? 315 : 55}, maxZoom:14, duration:0 });
  }, []);
  const arrangePins = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const groups = clusterRoutePins(markers.current.map(m => ({...map.project(m.marker.getLngLat()), index:m.index})));
    for (const group of groups) {
      const representative = group.includes(latest.current.selectedIndex) ? latest.current.selectedIndex : group[0];
      for (const index of group) {
        const item = markers.current.find(m => m.index === index)!;
        const stop = latest.current.stops[index];
        if (!stop) continue;
        item.el.hidden = index !== representative;
        item.el.style.display = index === representative ? '' : 'none';
        item.el.tabIndex = !latest.current.overview && index === representative ? 0 : -1;
        item.el.dataset.cluster = String(group.length > 1);
        item.el.dataset.members = group.join(',');
        item.el.setAttribute('aria-pressed', String(group.includes(latest.current.selectedIndex)));
        item.el.style.zIndex = group.includes(latest.current.selectedIndex) ? '3' : '1';
        item.el.firstElementChild!.textContent = group.length > 1 ? `${group.length}站` : String(index+1).padStart(2,'0');
        item.el.lastElementChild!.textContent = group.length > 1 ? `${group.length} 处停留 · 点击展开` : stop.name;
        item.el.setAttribute('aria-label', group.length > 1 ? `放大查看附近 ${group.length} 个地点` : `在地图上查看第 ${index+1} 站：${stop.name}`);
      }
    }
  }, []);

  useEffect(() => {
    if (!host.current) return;
    setLoadedMap(null); setStatus('正在铺开街道地图…');
    let map: maplibregl.Map, disposed = false, streetLoaded = false, fallbackLoaded = false;
    try {
      maplibregl.setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).href);
      map = new maplibregl.Map({ container:host.current, center:latest.current.center, zoom:11, maxZoom:18, attributionControl:false, interactive:!latest.current.overview,
        style:{ version:8, sources:{
          streets:{type:'raster', tiles:[...AMAP_NORMAL_TILES],tileSize:256,maxzoom:18,attribution:AMAP_ATTRIBUTION},
          backup:{type:'raster', tiles:[...ESRI_STREET_TILES],tileSize:256,maxzoom:19,attribution:ESRI_ATTRIBUTION},
        },layers:[
          {id:'paper',type:'background',paint:{'background-color':'#f4f1e9'}},
          {id:'backup',type:'raster',source:'backup',layout:{visibility:'none'},paint:{'raster-saturation':-.7,'raster-contrast':-.08}},
          {id:'streets',type:'raster',source:'streets',paint:{'raster-saturation':-.7,'raster-contrast':-.08}},
        ]},
      });
      mapRef.current = map;
      map.addControl(new maplibregl.AttributionControl({compact:true}), 'bottom-right');
      map.on('style.load', () => { if (disposed) return; setLoadedMap(map); fit(); });
      map.on('moveend', arrangePins);
      map.on('sourcedata', e => {
        const data = e as maplibregl.MapSourceDataEvent & {tile?:{state?:string}};
        if (data.tile?.state !== 'loaded') return;
        if (e.sourceId === 'streets') { streetLoaded = true; setStatus(''); }
        if (e.sourceId === 'backup') { fallbackLoaded = true; if (!streetLoaded) setStatus('已使用备用街道地图'); }
      });
      map.on('error', () => { /* Tile failures are assessed after the load window. */ });
    } catch { setStatus('地图暂时无法显示，仍可在下方查看行程。'); return; }
    const fallback = setTimeout(() => { if (!streetLoaded && map.getLayer('backup')) { map.setLayoutProperty('backup','visibility','visible'); setStatus('正在尝试备用地图…'); } }, 10000);
    const unavailable = setTimeout(() => { if (!streetLoaded && !fallbackLoaded) setStatus('街道地图未能加载，请重试。地点列表仍可查看。'); }, 20000);
    const observer = new ResizeObserver(() => { if (!disposed) { map.resize(); if (latest.current.overview) { fit(); arrangePins(); } } });
    observer.observe(host.current);
    return () => { disposed = true; clearTimeout(fallback); clearTimeout(unavailable); observer.disconnect(); markers.current.forEach(m => m.marker.remove()); markers.current = []; map.remove(); mapRef.current = null; };
  }, [generation, fit, arrangePins]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || loadedMap !== map) return;
    const data: GeoJSON.FeatureCollection = {type:'FeatureCollection',features:routeLineFeatures(stops)};
    const source = map.getSource('visit-order') as maplibregl.GeoJSONSource | undefined;
    if (source) source.setData(data);
    else {
      map.addSource('visit-order',{type:'geojson',data});
      map.addLayer({id:'route-halo',type:'line',source:'visit-order',paint:{'line-color':'#fffdf8','line-width':7,'line-opacity':.85}});
      map.addLayer({id:'route-order',type:'line',source:'visit-order',paint:{'line-color':GLOBE_SEASONS[latest.current.season].accent,'line-width':2.5,'line-dasharray':[2,2]}});
    }
    markers.current.forEach(m => m.marker.remove());
    markers.current = stops.flatMap((stop, i) => {
      if (!validLngLat(stop.lnglat)) return [];
      const el = document.createElement('button');
      el.className = styles.mapPin;
      if (latest.current.overview) { el.setAttribute('aria-hidden','true'); el.style.pointerEvents='none'; }
      el.setAttribute('aria-label', `在地图上查看第 ${i + 1} 站：${stop.name}`);
      const number = document.createElement('span'); number.textContent = String(i + 1).padStart(2,'0');
      const label = document.createElement('strong'); label.textContent = stop.name;
      el.append(number, label); el.addEventListener('click', () => {
        const members = (el.dataset.members || String(i)).split(',').map(Number);
        if (members.length < 2) { onSelectRef.current(i); return; }
        const bounds = new maplibregl.LngLatBounds();
        members.forEach(index => bounds.extend(latest.current.stops[index].lnglat));
        map.fitBounds(bounds, {padding:70,maxZoom:17,duration:matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 450});
      });
      const marker = new maplibregl.Marker({element:el,anchor:'center'}).setLngLat(stop.lnglat).addTo(map);
      return [{marker,el,index:i}];
    });
    fit(); arrangePins();
  }, [loadedMap, stops, fit, arrangePins]);
  useEffect(() => {
    arrangePins();
    const map = mapRef.current, stop = stops[selectedIndex];
    if (!overview && map && loadedMap === map && stop && validLngLat(stop.lnglat) && !map.getBounds().contains(stop.lnglat)) map.panTo(stop.lnglat,{duration:matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 450});
  }, [selectedIndex, loadedMap, stops, arrangePins, overview]);
  useEffect(() => { const map = mapRef.current; if (map?.getLayer('route-order')) map.setPaintProperty('route-order','line-color',GLOBE_SEASONS[season].accent); }, [season, loadedMap]);
  useEffect(() => { if (!loadedMap) return; const timer = setTimeout(() => { mapRef.current?.resize(); fit(); }, 380); return () => clearTimeout(timer); }, [expanded, loadedMap, fit]);
  const selected = stops[selectedIndex];
  return <div className={styles.localMap} data-expanded={expanded} data-overview={overview}>
    <div ref={host} className={styles.mapEngine} aria-label="街道地图" />
    {status && <div className={styles.mapStatus} role="status"><span>{status}</span>{status.includes('重试') && <button onClick={() => setGeneration(n => n + 1)}><RefreshCw size={13}/>重试</button>}</div>}
    {expanded && <aside className={styles.routePanel} aria-label="当天地点"><p>这一天，慢慢走</p><h3>{stops.length} 处值得停留的地方</h3><ol>{stops.map((stop,i) => <li key={i}><button aria-pressed={i===selectedIndex} onClick={()=>onSelect(i)}><span>{String(i+1).padStart(2,'0')}</span><div><strong>{stop.name}</strong><small>{stop.time || '时间待安排'}{!validLngLat(stop.lnglat) ? ' · 位置待确认' : ''}</small></div></button></li>)}</ol></aside>}
    {!overview && <div className={styles.localControls}><button onClick={()=>mapRef.current?.zoomIn()} aria-label="放大街道地图"><Plus size={17}/></button><button onClick={()=>mapRef.current?.zoomOut()} aria-label="缩小街道地图"><Minus size={17}/></button><button onClick={fit} aria-label="查看当天完整路线"><LocateFixed size={17}/></button></div>}
    <span className={styles.routeDisclaimer}>{overview ? '虚线表示游览顺序' : '虚线仅连接游览顺序 · 请按实际道路出行'}</span>
    {!overview && !expanded && selected && <div className={styles.mapSelected}><MapPin size={15}/><span><small>第 {selectedIndex+1} 站</small><strong>{selected.name}</strong></span><span>{selected.time || '时间待安排'}</span></div>}
  </div>;
}
