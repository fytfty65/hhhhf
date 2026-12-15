'use client';

import React, { useState, useEffect, useRef } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
// maplibre-gl 6.x **移除了默认导出**：5.x 的 `import maplibregl from 'maplibre-gl'` 会报 TS1192，
// 必须改成命名空间导入。这是 6.x 升级里我们唯一的破坏性改动（已验证）。
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  ArrowLeft,
  Box,
  Map as MapIcon,
  Compass,
  MessageSquareText,
  Navigation,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  Info,
  Activity,
  Globe2,
  RefreshCw,
  Plus,
  Minus,
  LocateFixed,
} from 'lucide-react';
import RouteSchematicMap from './components/RouteSchematicMap';
import { useStudioMap, type StudioMapOptions } from './components/useStudioMap';
import { useStudioBasemap } from './components/useStudioBasemap';
import StudioMapInk from './components/StudioMapInk';
import StudioMapAtmosphere, { type StudioAtmosphere } from './components/StudioMapAtmosphere';
import { motion, AnimatePresence } from 'framer-motion';
import {
  AMAP_LABEL_TILES,
  AMAP_NORMAL_TILES,
  AMAP_SATELLITE_TILES,
  AMAP_ATTRIBUTION,
  ESRI_ATTRIBUTION,
  ESRI_SATELLITE_TILES,
  ESRI_STREET_TILES,
  MAP_FALLBACK_GRACE_MS,
  MAP_TILE_TIMEOUT_MS,
  OSM_ATTRIBUTION,
  OSM_TILES,
  validLngLat,
} from './lib/mapTiles';

// MapLibre 6 用 `import.meta.url` 相对推导 worker 地址；经 Next 打包后该地址落在
// `/_next/static/chunks/` 下，而 worker 文件并不在那里 —— worker 启动失败后，
// 栅格底图（主线程解码）和 DOM 标记照常显示，但 GeoJSON 路线/文字箭头一块都不画，
// 线上"有编号点、没有橙色连线"就是这么来的。用构建器能识别的 `new URL(...)`
// 让 worker 产物随包输出，再把真实地址交给 MapLibre（全局只设置一次）。
let workerUrlConfigured = false;
const configureMapLibreWorker = () => {
  if (workerUrlConfigured || typeof window === 'undefined') return;
  try {
    maplibregl.setWorkerUrl(
      new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).href,
    );
    workerUrlConfigured = true;
  } catch (error) {
    console.warn('[map] 无法定位 MapLibre worker，路线连线可能无法渲染', error);
  }
};

// 👑 SSR 安全导入：动态加载 3D 地球组件，彻底解决 Next.js Window 对象未定义报错
const WorldSafetyGlobe = dynamic(() => import('./components/WorldSafetyGlobe'), {
  ssr: false,
  loading: () => (
    <div className="fixed inset-0 z-[100] bg-slate-950/90 backdrop-blur-md text-white flex flex-col items-center justify-center gap-3">
      <div className="w-8 h-8 border-4 border-orange-500 border-t-transparent rounded-full animate-spin" />
      <span className="text-xs font-bold text-slate-300">正在展开目的地地球…</span>
    </div>
  )
});

export interface RoutePoint {
  day?: number;
  is_hotel?: boolean;
  type?: string;
  rating?: string | number;
  name: string;
  lnglat: [number, number];
  color: string;
  desc: string;
  time?: string;
  transport?: string;
  arrival_leg?: import('./lib/journeyPlanner').ArrivalLeg;
  schedule_note?: string;
  stay_note?: string;
  tags?: string[];
  category?: string;
  cost?: string;
  cost_estimate?: string | null;
  data_sources?: Record<string, unknown>;
  estimated?: boolean;
  trust_reason?: string;
  photos?: string[];
  riskScore?: number; // 👑 节点级风险画像（后端下发）
  crowdedness?: string;
}

export interface SafetyAlert {
  type: string;
  level: 'LOW' | 'MEDIUM' | 'HIGH';
  title: string;
  detail: string;
  position?: [number, number];
}

export interface SafetyInfo {
  city?: string;
  cii_score?: number;
  risk_level?: 'LOW' | 'MEDIUM' | 'HIGH';
  active_alerts?: SafetyAlert[];
  safety_advice?: string;
  // 👑 后端下发的五维风险评分（替代前端字符串猜测）
  crime_score?: number;
  weather_score?: number;
  political_score?: number;
  health_score?: number;
  traffic_score?: number;
  is_estimated?: boolean;
}

interface MapProps {
  targetCityInfo?: { name: string; lnglat: [number, number] };
  studio?: StudioMapOptions;
  studioMode?: boolean;
  studioAtmosphere?: StudioAtmosphere;
  destinationCity?: string;
  phase: 'drafting' | 'deduction' | 'decision';
  selectedPoiIndex: number | null;
  onPoiSelect: (index: number) => void;
  luoyangRoute?: RoutePoint[];
  /** 整个行程的节点（所有天）。当天没有节点时地图改为展示整个行程，避免"地图永远是空的" */
  allRoute?: RoutePoint[];
  activeDay?: number;
  actualPath?: [number, number][]; 
  safetyInfo?: SafetyInfo; // 👑 WorldMonitor 实时安全风控数据
  weatherInfo?: any; // 👑 高德/心知实时气象
  trafficInfo?: any; // 👑 高德实时路况
  onExit?: () => void;
  onWakeAgent?: () => void;
  editorial?: { view: 'split' | 'theater' | 'roadbook'; season: 'spring' | 'summer' | 'autumn' | 'winter'; globeRequest: number; sheet?: 'low' | 'half' | 'full' };
}

export default function InteractiveAmapComponent({
  targetCityInfo,
  destinationCity,
  phase,
  selectedPoiIndex,
  onPoiSelect,
  luoyangRoute = [],
  allRoute = [],
  activeDay,
  actualPath = [], 
  safetyInfo,
  weatherInfo,
  trafficInfo,
  onExit,
  onWakeAgent,
  editorial, studio, studioMode = false, studioAtmosphere,
}: MapProps) {
  // 当天节点 / 整个行程：**当天为空时不要交白卷** —— 改成展示整个行程（并在示意图里说明）。
  const dayNodes = Array.isArray(luoyangRoute) ? luoyangRoute : [];
  const overviewNodes = Array.isArray(allRoute) && allRoute.length > 0 ? allRoute : dayNodes;
  const mapScope: 'day' | 'overview' = dayNodes.length > 0 ? 'day' : 'overview';
  const activeNodes = mapScope === 'day' ? dayNodes : overviewNodes;
  const renderRoute = activeNodes.filter((point) => validLngLat(point.lnglat));
  const mapContainer = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<maplibregl.Map | null>(null);
  const routeAccent = editorial ? ({ spring: '#a25360', summer: '#3d7164', autumn: '#a25b32', winter: '#566e9c' }[editorial.season]) : '#f97316';
  const cameraPadding = () => {
    const width = mapContainer.current?.clientWidth || 1200;
    const height = mapContainer.current?.clientHeight || 800;
    if (!editorial) return { top: 90, right: 90, bottom: 90, left: 90 };
    if (editorial.view === 'theater') {
      const mobile = width < 761;
      const top = mobile ? (height <= 740 ? 286 : 336) : 300;
      const side = mobile ? 50 : 110;
      return { top: Math.min(top, height * .41), bottom: Math.min(mobile ? 335 : 300, height * .45), left: side, right: side };
    }
    if (width < 761 && editorial.view === 'split') {
      if (editorial.sheet === 'low') return { top: 162, bottom: 145, left: 45, right: 45 };
      // Put the pin above the mobile sheet, accounting for the label above the anchor.
      const compact = height <= 740 || width <= 365;
      const visible = Math.max(compact ? 133 : 150, height * (compact ? .25 : .32));
      return { top: Math.min(198, visible - 16), bottom: height - visible + 6, left: 45, right: 45 };
    }
    if (width < 761) return { top: Math.min(260, height * .35), right: 45, bottom: 180, left: 45 };
    return { top: 165, right: 100, bottom: 100, left: editorial.view === 'split' ? Math.min(480, Math.max(width * .33, 390)) + 70 : 100 };
  };
  const markersRef = useRef<{ marker: maplibregl.Marker; root: Root; el: HTMLDivElement }[]>([]);
  const routeLayerWarnedRef = useRef(false);

  const [mapStyle, setMapStyle] = useState<'normal' | 'satellite'>('normal');
  const [showTraffic, setShowTraffic] = useState(false);
  const [showPoiInfo, setShowPoiInfo] = useState<number | null>(null);
  const [showSafetyCard, setShowSafetyCard] = useState(false);
  const [show3DGlobe, setShow3DGlobe] = useState(false); // 👑 3D 态势大屏模态框开关
  const [mapLoaded, setMapLoaded] = useState(false);
  const [tileFallback, setTileFallback] = useState(false);
  // 只要**任意一块底图瓦片**画出来了就置 true；一直是 false 时用离线示意图兜底，
  // 保证地图区永远不是一块空白（沙箱/受限网络实测：一个瓦片请求都发不出去）。
  const [basemapPainted, setBasemapPainted] = useState(false);
  const [tileError, setTileError] = useState('');
  const [tileRetrying, setTileRetrying] = useState(false);
  const [mapEngineError, setMapEngineError] = useState('');
  const [mapGeneration, setMapGeneration] = useState(0);
  // 2.5D 透视沙盘开关：默认仍是平面导航（尊重原「强制 2D」的产品决策），
  // 打开后统一接管初始化 / flyTo / fitBounds 的 pitch 与 bearing（共 4 处）。
  // ref 与 state 同步写：ref 供相机相关 effect 无副作用读取，state 只驱动按钮态。
  const [perspectiveOn, setPerspectiveOn] = useState(false);
  const perspectiveRef = useRef(false);
  const tileFallbackRef = useRef(false);
  const tileErrorCountRef = useRef(0);
  const mapStyleRef = useRef(mapStyle);

  useEffect(() => {
    mapStyleRef.current = mapStyle;
  }, [mapStyle]);

  // ================= 1. 初始化 2D 地图引擎 (高德Tile底图 + MapLibre GL) =================
  useEffect(() => {
    if (!mapContainer.current || mapInstance.current) return;
    setMapEngineError('');

    let map: maplibregl.Map;
    try {
      configureMapLibreWorker();
      map = new maplibregl.Map({
      container: mapContainer.current,
      style: {
        version: 8,
        sources: {
          'amap-normal': {
            type: 'raster',
            tiles: [...AMAP_NORMAL_TILES],
            tileSize: 256,
            maxzoom: 18,
            attribution: AMAP_ATTRIBUTION,
          },
          'amap-satellite': {
            type: 'raster',
            tiles: [...AMAP_SATELLITE_TILES],
            tileSize: 256,
            maxzoom: 18,
            attribution: AMAP_ATTRIBUTION,
          },
          'amap-labels': {
            type: 'raster',
            tiles: [...AMAP_LABEL_TILES],
            tileSize: 256,
            maxzoom: 18,
            attribution: AMAP_ATTRIBUTION,
          },
          'fallback-normal': {
            type: 'raster',
            tiles: [...ESRI_STREET_TILES],
            tileSize: 256,
            maxzoom: 19,
            attribution: ESRI_ATTRIBUTION,
          },
          'fallback-osm': {
            type: 'raster',
            tiles: [...OSM_TILES],
            tileSize: 256,
            maxzoom: 19,
            attribution: OSM_ATTRIBUTION,
          },
          'fallback-satellite': {
            type: 'raster',
            tiles: [...ESRI_SATELLITE_TILES],
            tileSize: 256,
            maxzoom: 19,
            attribution: ESRI_ATTRIBUTION,
          }
        },
        layers: [
          { id: 'map-background', type: 'background', paint: { 'background-color': '#fff8ef', 'background-opacity': 0 } },
          // Keep a provider-independent underlay visible from the first frame.
          // Esri street map is the first fallback (reachable on networks where
          // OSM times out); OSM stays as the last resort and is only revealed
          // when Esri produces nothing either.
          { id: 'layer-fallback-normal', type: 'raster', source: 'fallback-normal', minzoom: 0, maxzoom: 22, layout: { visibility: 'visible' } },
          { id: 'layer-fallback-osm', type: 'raster', source: 'fallback-osm', minzoom: 0, maxzoom: 22, layout: { visibility: 'none' } },
          { id: 'layer-fallback-satellite', type: 'raster', source: 'fallback-satellite', minzoom: 0, maxzoom: 22, layout: { visibility: 'none' } },
          { id: 'layer-normal', type: 'raster', source: 'amap-normal', minzoom: 0, maxzoom: 22, layout: { visibility: 'visible' } },
          { id: 'layer-satellite', type: 'raster', source: 'amap-satellite', minzoom: 0, maxzoom: 22, layout: { visibility: 'none' } },
          { id: 'layer-satellite-labels', type: 'raster', source: 'amap-labels', minzoom: 0, maxzoom: 22, layout: { visibility: 'none' } }
        ]
      },
      center: renderRoute.length > 0 ? renderRoute[0].lnglat : [104.0665, 30.5722],
      zoom: 12,
      // 默认仍是 2D 平面视角（正北、无倾角）；用户点「透视沙盘」进入 2.5D，
      // 且重试重建地图（mapGeneration 变化）时如实恢复当前视角档位，不偷偷拍平。
      pitch: perspectiveRef.current ? 50 : 0,
      bearing: perspectiveRef.current ? -16 : 0,
      // MapLibre v5 会默认自动添加一个带 "MapLibre" 自定义归属的 AttributionControl，
      // 下方显式 addControl 再加一个会导致右下角两个归属 pill 堆叠，这里关掉默认控件。
      attributionControl: false
      });
    } catch {
      setMapEngineError('地图引擎暂不可用，请检查浏览器图形加速后重试');
      setTileRetrying(false);
      return;
    }

    // Keep MapLibre's zoom controls away from the back button and the action
    // toolbar. The responsive CSS repositions this group on narrow screens.
    if (!editorial && !studioMode) map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-left');
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
    
    let fallbackTimer: number | undefined;
    let graceTimer: number | undefined;
    let styleReady = false;
    let firstTileSeen = false;
    let fallbackTileSeen = false;
    const activateFallback = (message = '高德底图暂时不可达，已切换备用底图（Esri）') => {
      if (studioMode && map.getContainer().dataset.studioBasemap === 'vector') return;
      if (tileFallbackRef.current) return;
      if (!styleReady) {
        setTileError(message);
        setTileRetrying(false);
        return;
      }
      tileFallbackRef.current = true;
      setTileFallback(true);
      setTileError(message);
      setTileRetrying(false);
      // 备用底图在**下面**：揭示它即可，**不隐藏高德图层**。
      // 高德图层若真的坏，它的瓦片是透明的，备用底图自然露出来；若只是慢/抖动，
      // 它自己会盖回备用底图（下面 sourcedata 里一旦看到高德瓦片就恢复"正常"）。
      // 之前"一切换就把高德藏掉"会把一次误判变成不可逆的白板（OSM 不通时尤其致命）。
      if (map.getLayer('layer-fallback-normal')) map.setLayoutProperty('layer-fallback-normal', 'visibility', 'visible');
      map.resize();
      map.triggerRepaint();
      // 观察窗口：既没有备用瓦片、也没有高德瓦片 → 如实说"底图取不到"，
      // 并放开最后一级 OSM（聊胜于无），绝不假装备用底图在工作。
      if (graceTimer !== undefined) window.clearTimeout(graceTimer);
      graceTimer = window.setTimeout(() => {
        if (fallbackTileSeen || firstTileSeen) return;
        if (map.getLayer('layer-fallback-osm')) map.setLayoutProperty('layer-fallback-osm', 'visibility', 'visible');
        setTileError('底图暂时取不到（高德与备用底图都不通），路线与编号仍可读');
        map.triggerRepaint();
      }, MAP_FALLBACK_GRACE_MS);
    };
    const armFallbackTimer = () => {
      if (fallbackTimer !== undefined) window.clearTimeout(fallbackTimer);
      fallbackTimer = window.setTimeout(() => {
        // `firstTileSeen` 现在只由**真正加载成功的瓦片**置位（见 sourcedata）：
        // 之前用 `sourceDataType === 'content'` 判断，瓦片全挂时它照样触发，
        // 于是"一个瓦片都没画出来"也不会走降级 —— 实测就是这么漏的。
        if (!firstTileSeen || tileErrorCountRef.current > 0) activateFallback();
      }, MAP_TILE_TIMEOUT_MS);
    };
    const markStyleReady = () => {
      if (styleReady) return;
      styleReady = true;
      setMapLoaded(true);
      setTileRetrying(false);
      // The map can be created while its parent is still transitioning from
      // hidden to visible. Resize on the next frame to avoid a black canvas.
      requestAnimationFrame(() => { try { map.resize(); } catch {} });
      armFallbackTimer();
    };
    // Do not block the whole planning workspace on remote raster tiles. The
    // inline style is interactive as soon as styledata fires; provider health
    // is tracked separately and can fall back without a black loading screen.
    map.once('styledata', markStyleReady);
    map.on('load', markStyleReady);
    queueMicrotask(() => {
      try { if (map.getStyle() && map.isStyleLoaded()) markStyleReady(); } catch {}
    });
    // A malformed WebGL context or a blocked style request can prevent the
    // `load` event altogether. Surface a recoverable state instead of leaving
    // an apparently dead canvas on screen.
    const styleTimer = window.setTimeout(() => {
      if (!styleReady) activateFallback('地图引擎加载超时，已切换备用地图');
    }, MAP_TILE_TIMEOUT_MS + 2500);
    map.on('sourcedata', (event: any) => {
      const sourceId = String(event?.sourceId || '');
      const realTileLoaded = event?.tile?.state === 'loaded';
      if (realTileLoaded && sourceId.startsWith('amap-')) {
        firstTileSeen = true;
        setBasemapPainted(true);
        tileErrorCountRef.current = 0;
        // 高德瓦片到了 = 底图其实是好的：撤销可能的误判（回到"正常"），
        // 而不是一直挂着"已切换备用底图"这个已经不成立的结论。
        if (tileFallbackRef.current) {
          tileFallbackRef.current = false;
          setTileFallback(false);
          if (graceTimer !== undefined) window.clearTimeout(graceTimer);
          if (map.getLayer('layer-fallback-osm')) map.setLayoutProperty('layer-fallback-osm', 'visibility', 'none');
        }
        setTileError('');
        setTileRetrying(false);
        return;
      }
      if (realTileLoaded && sourceId.startsWith('fallback-')) {
        fallbackTileSeen = true;
        setBasemapPainted(true);
      }
    });
    const handleTileError = (event: any) => {
      const sourceId = String(event?.sourceId || event?.source?.id || '');
      // Ignore style/glyph errors without a source id; the timeout above is
      // the backstop for a style that never reaches the loaded state.
      if (!sourceId.startsWith('amap-')) return;
      // 不再要求 `styleReady`：瓦片可能在样式就绪**之前**就整批失败（代理 500、DNS 立刻失败），
      // 之前这里直接 return，导致三连错被吞掉、用户永远看不到降级提示（实测复现）。
      tileErrorCountRef.current += 1;
      // One tile may fail transiently. Wait for a few failures before
      // switching providers so the normal multi-host AMap source can recover.
      if (tileErrorCountRef.current >= 3) activateFallback();
    };
    map.on('error', handleTileError);

    mapInstance.current = map;

    return () => {
      if (fallbackTimer !== undefined) window.clearTimeout(fallbackTimer);
      if (styleTimer !== undefined) window.clearTimeout(styleTimer);
      if (graceTimer !== undefined) window.clearTimeout(graceTimer);
      map.off('load', markStyleReady);
      map.off('error', handleTileError);
      // React 18/19 warns when a portal root is synchronously unmounted while
      // another render is in progress. Detach markers now, then unmount their
      // React roots in a macrotask after the current commit has completed.
      const staleMarkers = markersRef.current;
      markersRef.current = [];
      staleMarkers.forEach(({ marker, root }) => {
        marker.remove();
        window.setTimeout(() => {
          try { root.unmount(); } catch {}
        }, 0);
      });
      map.remove();
      mapInstance.current = null;
      tileFallbackRef.current = false;
    };
  }, [mapGeneration]);

  // MapLibre does not observe every parent transition (for example a
  // full-screen visualizer opening after a route panel closes). Keep its
  // canvas in sync with the actual container dimensions.
  useEffect(() => {
    const container = mapContainer.current;
    const map = mapInstance.current;
    if (!container || !map) return;
    let frame = 0;
    const resize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { try { map.resize(); } catch {} });
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    window.addEventListener('resize', resize, { passive: true });
    resize();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', resize);
      cancelAnimationFrame(frame);
    };
  }, [mapLoaded]);

  // ================= 2. 动态切换图层 (卫星/路况/标准) =================
  useEffect(() => {
    if (!mapLoaded || !mapInstance.current) return;
    const map = mapInstance.current;

    const useFallback = tileFallback || tileFallbackRef.current;
    if (mapStyle === 'satellite') {
      // Keep the standard fallback below satellite imagery. If both AMap and
      // Esri are blocked, users still retain a usable route map instead of a
      // blank canvas while the satellite source retries.
      if (map.getLayer('layer-fallback-normal')) map.setLayoutProperty('layer-fallback-normal', 'visibility', 'visible');
      if (map.getLayer('layer-fallback-satellite')) map.setLayoutProperty('layer-fallback-satellite', 'visibility', 'visible');
      if (map.getLayer('layer-normal')) map.setLayoutProperty('layer-normal', 'visibility', 'none');
      if (map.getLayer('layer-satellite')) map.setLayoutProperty('layer-satellite', 'visibility', useFallback ? 'none' : 'visible');
      if (map.getLayer('layer-satellite-labels')) map.setLayoutProperty('layer-satellite-labels', 'visibility', useFallback ? 'none' : 'visible');
    } else {
      if (map.getLayer('layer-satellite')) map.setLayoutProperty('layer-satellite', 'visibility', 'none');
      if (map.getLayer('layer-satellite-labels')) map.setLayoutProperty('layer-satellite-labels', 'visibility', 'none');
      // 标准图下**不因为"进了备用模式"就藏掉高德**：坏瓦片本来就透明，好的瓦片能自己盖回来；
      // 藏掉之后一次误判就再也回不来了。
      if (map.getLayer('layer-normal')) map.setLayoutProperty('layer-normal', 'visibility', 'visible');
      if (map.getLayer('layer-fallback-normal')) map.setLayoutProperty('layer-fallback-normal', 'visibility', 'visible');
      if (map.getLayer('layer-fallback-satellite')) map.setLayoutProperty('layer-fallback-satellite', 'visibility', 'none');
    }

    if (showTraffic) {
      if (!map.getSource('amap-traffic')) {
        map.addSource('amap-traffic', {
          type: 'raster',
          tiles: ['/amap-traffic?v=1.0&t=1&x={x}&y={y}&z={z}'],
          tileSize: 256,
          maxzoom: 18,
          attribution: AMAP_ATTRIBUTION,
        });
      }
      if (!map.getLayer('traffic-layer')) {
        // 路况是栅格层，必须压在路线之下；插入到路线最底层（casing）之前。
        // 若路线图层还没建好，则追加到末尾 —— 之后路线图层会追加到它上面。
        const beforeRoute = ['route-layer-casing', 'route-layer-inner', 'route-layer-arrows']
          .find((id) => map.getLayer(id));
        map.addLayer({
          id: 'traffic-layer',
          type: 'raster',
          source: 'amap-traffic',
          minzoom: 5,
          maxzoom: 22,
          paint: { 'raster-opacity': 0.85 }
        }, beforeRoute);
      }
    } else if (map.getLayer('traffic-layer')) {
      map.removeLayer('traffic-layer');
      if (map.getSource('amap-traffic')) map.removeSource('amap-traffic');
    }
  }, [mapStyle, showTraffic, mapLoaded, tileFallback]);

  // 把复杂变长数组转为唯一稳定引用字符串，阻止 React 重渲染深度死循环
  const validActualPath = actualPath.filter((pt): pt is [number, number] => validLngLat(pt));
  const routeDataStr = JSON.stringify(renderRoute.map(pt => pt.lnglat));
  const actualPathStr = JSON.stringify(validActualPath);
  const markersDataStr = JSON.stringify(renderRoute.map(point => ({ ...point, sourceIndex: activeNodes.indexOf(point) })));

  // The fitBounds effect below also runs when switching views. The timeline and
  // the full-screen dock have different insets and require different zoom levels.
  useEffect(() => { if (editorial?.globeRequest) setShow3DGlobe(true); }, [editorial?.globeRequest]);
  useEffect(() => {
    const map = mapInstance.current;
    if (!mapLoaded || !map || (!editorial && !studioMode)) return;
    for (const id of ['layer-normal', 'layer-fallback-normal', 'layer-fallback-osm']) {
      if (map.getLayer(id)) { map.setPaintProperty(id, 'raster-saturation', -.82); map.setPaintProperty(id, 'raster-contrast', -.12); }
    }
    for (const id of ['route-layer-casing', 'route-layer-inner']) if (map.getLayer(id)) map.setPaintProperty(id, 'line-color', id.endsWith('inner') ? '#fffdf5' : routeAccent);
  }, [routeAccent, mapLoaded, routeDataStr, studioMode]);

  // ================= 3. 渲染专业级 2D 橙色导航路线与多节点视角缩放 =================
  useEffect(() => {
    if (!mapLoaded || !mapInstance.current) return;
    const map = mapInstance.current;
    if (renderRoute.length === 0) {
      const source = map.getSource('route-source') as maplibregl.GeoJSONSource | undefined;
      source?.setData({ type: 'FeatureCollection', features: [] });
      return;
    }

    if (renderRoute.length === 1) {
      map.flyTo({
        center: renderRoute[0].lnglat,
        zoom: 14,
        padding: cameraPadding(),
        pitch: perspectiveRef.current ? 50 : 0,
        bearing: perspectiveRef.current ? -16 : 0,
        duration: 1500
      });
    } else {
      const bounds = new maplibregl.LngLatBounds();
      renderRoute.forEach(pt => {
        // 👑 防御性校验：仅对合法 [lng,lat] 数组扩展视界，杜绝后端/LLM 输出非法坐标导致 LngLatLike 崩溃
        if (pt && Array.isArray(pt.lnglat) && pt.lnglat.length >= 2) {
          const lng = Number(pt.lnglat[0]);
          const lat = Number(pt.lnglat[1]);
          if (Number.isFinite(lng) && Number.isFinite(lat)) {
            bounds.extend([lng, lat]);
          }
        }
      });
      if (validActualPath.length > 0) {
        validActualPath.forEach(pt => bounds.extend(pt));
      }
      if (!bounds.isEmpty()) {
        map.fitBounds(bounds, {
          // flyTo persists padding. Do not add it twice on the next day or view.
          absolutePadding: Boolean(editorial),
          padding: cameraPadding(),
          maxZoom: 15,
          pitch: perspectiveRef.current ? 45 : 0,
          bearing: perspectiveRef.current ? -16 : 0,
          duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 800
        });
      }
    }

    if (renderRoute.length < 2) {
      const source = map.getSource('route-source') as maplibregl.GeoJSONSource | undefined;
      source?.setData({ type: 'FeatureCollection', features: [] });
      return;
    }

    const finalCoordinates = validActualPath.length > 0
      ? JSON.parse(actualPathStr) 
      : JSON.parse(routeDataStr);
    if (!Array.isArray(finalCoordinates) || finalCoordinates.length < 2) return;

    const routeGeoJSON: GeoJSON.Feature<GeoJSON.LineString> = {
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: finalCoordinates }
    };

    const routeLayers: maplibregl.AddLayerObject[] = [
      // 1. 底层马路包边（暗橙色）
      {
        id: 'route-layer-casing',
        type: 'line',
        source: 'route-source',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': editorial ? routeAccent : phase === 'deduction' ? '#b45309' : '#c2410c',
          'line-width': phase === 'deduction' ? 6 : 10,
        }
      },
      // 2. 亮色高线核心（活力橙）
      {
        id: 'route-layer-inner',
        type: 'line',
        source: 'route-source',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': editorial ? '#fffdf5' : phase === 'deduction' ? '#f59e0b' : '#f97316',
          'line-width': editorial ? 2 : phase === 'deduction' ? 3 : 6,
          'line-dasharray': validActualPath.length === 0 || phase === 'drafting' ? [2, 2] : [1]
        }
      },
      // 3. 沿着轨迹自适应旋转指示箭头
      {
        id: 'route-layer-arrows',
        type: 'symbol',
        source: 'route-source',
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 60,
          'text-field': '▶',
          'text-size': 12,
          'text-keep-upright': false
        },
        paint: {
          'text-color': '#ffffff',
          'text-halo-color': '#f97316',
          'text-halo-width': 1.5
        }
      }
    ];
    if (editorial) routeLayers.pop(); // Decorative arrows imply navigation; simple location links need none.

    // 幂等 + 自愈：无论 style 何时就绪、无论 source/图层是否被移除过，
    // 只要缺 route-source 或任一 route-layer-* 就补上（source 存在时只更新数据）。
    // style 尚未就绪时 addSource/addLayer 会抛 "Style is not done loading."，
    // 这里短暂重试；真的失败才 warn 一次，不吞掉错误。
    let retryTimer: number | undefined;
    let cancelled = false;
    let dataSynced = false;
    const syncRouteLayers = (attempt: number) => {
      if (cancelled) return;
      try {
        const source = map.getSource('route-source') as maplibregl.GeoJSONSource | undefined;
        if (!source) {
          map.addSource('route-source', { type: 'geojson', data: routeGeoJSON });
          dataSynced = true;
        } else if (!dataSynced) {
          source.setData(routeGeoJSON);
          dataSynced = true;
        }

        for (const layer of routeLayers) {
          if (map.getLayer(layer.id)) continue;
          // 保持 casing → inner → arrows 的叠加顺序（补录被移除的图层时尤其重要）。
          const above: string[] = layer.id === 'route-layer-casing'
            ? ['route-layer-inner', 'route-layer-arrows']
            : layer.id === 'route-layer-inner'
              ? ['route-layer-arrows']
              : [];
          const beforeId = above.find((id) => map.getLayer(id));
          map.addLayer(layer, beforeId);
        }
      } catch (error) {
        if (attempt < 3) {
          retryTimer = window.setTimeout(() => syncRouteLayers(attempt + 1), 600);
          return;
        }
        if (!routeLayerWarnedRef.current) {
          routeLayerWarnedRef.current = true;
          console.warn('[map] 路线图层添加失败，连线可能不显示', error);
        }
      }
    };
    syncRouteLayers(0);
    // style 一旦被替换/重载（图层与 source 被清空），重新补齐，避免"线突然消失"。
    const onStyleData = () => syncRouteLayers(0);
    map.on('styledata', onStyleData);

    return () => {
      cancelled = true;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      map.off('styledata', onStyleData);
    };
  }, [routeDataStr, actualPathStr, phase, mapLoaded, editorial?.view, editorial?.sheet]);

  // ================= 4. 点击景点智能平移 (FlyTo)：透视档自动带 2.5D 运镜 =================
  const lastFocus = useRef<{ index: number | null; route: string } | null>(null);
  useEffect(() => {
    if (!mapLoaded || !mapInstance.current || selectedPoiIndex === null) return;
    const previous = lastFocus.current;
    lastFocus.current = { index: selectedPoiIndex, route: routeDataStr };
    // First display and a change of day should show every stop, not zoom into stop 1.
    const focusSheet = editorial?.view === 'split' && editorial.sheet === 'half' && (mapContainer.current?.clientWidth || 1200) < 761;
    if (editorial && !focusSheet && (!previous || previous.route !== routeDataStr || previous.index === selectedPoiIndex)) return;

    const targetLngLat = activeNodes[selectedPoiIndex]?.lnglat;
    if (validLngLat(targetLngLat)) {
      mapInstance.current.flyTo({
        center: targetLngLat,
        padding: cameraPadding(),
        zoom: 15,
        pitch: perspectiveRef.current ? 55 : 0,
        bearing: perspectiveRef.current ? (selectedPoiIndex % 2 === 0 ? 18 : -18) : 0,
        ...(matchMedia('(prefers-reduced-motion: reduce)').matches ? { duration: 0 } : {}),
        speed: 1.2,
        curve: 1.4
      });
    }
  }, [selectedPoiIndex, mapLoaded, routeDataStr, editorial?.sheet, editorial?.view]);

  // ================= 5. Marker 2.5D 立柱图钉与悬停信息牌 =================
  // 重建治理：Marker 只随路线数据（markersDataStr）创建/销毁一次；选中与悬停
  // 态改为在已挂载 DOM 上直接切换 data-active / data-hovered（CSS 消费），
  // 不再整批 unmount/remount —— 之前每次 hover 都会重建全部 createRoot，
  // 节点一多就掉帧。图钉仍是真实 <button>，键盘可聚焦、aria-label 不变。
  useEffect(() => {
    if (!mapLoaded || !mapInstance.current) return;
    const map = mapInstance.current;

    markersRef.current.forEach(item => {
      setTimeout(() => {
        try { item.root.unmount(); } catch(e) {}
      }, 0);
      item.marker.remove();
    });
    markersRef.current = [];

    const currentRoute = JSON.parse(markersDataStr) as (RoutePoint & { sourceIndex: number })[];

    currentRoute.forEach((poi) => {
      const index = poi.sourceIndex;
      const el = document.createElement('div');
      el.dataset.sourceIndex = String(index);
      const root = createRoot(el);

      root.render(
        <button
          type="button"
          aria-label={`查看 ${poi.name} 详情`}
          data-active={selectedPoiIndex === index}
          className="map-pin relative cursor-pointer group flex flex-col items-center p-0 bg-transparent border-0"
          onClick={(e) => {
            e.stopPropagation();
            onPoiSelect(index);
            setShowPoiInfo(prev => prev === index ? null : index);
          }}
          onMouseEnter={() => setShowPoiInfo(index)}
          onMouseLeave={() => setShowPoiInfo(null)}
        >
          <div data-pin-tip className="map-pin-tip">
            <div className="font-bold text-sm mb-1 text-orange-400 truncate">{poi.name}</div>
            <div className="text-xs text-slate-300 line-clamp-2 leading-relaxed">{poi.desc}</div>
            {poi.transport && (
              <div className="mt-2 text-[11px] text-orange-300 font-bold flex items-center gap-1 border-t border-slate-800 pt-1.5">
                <Navigation className="w-3 h-3"/> {poi.transport}
              </div>
            )}
          </div>

          <span data-pin-badge className="map-pin-badge w-9 h-9">
            <span className="text-xs font-black">{index + 1}</span>
          </span>
          {editorial && <span className="editorial-pin-label">{String(index + 1).padStart(2, '0')} {poi.name}</span>}
          <span aria-hidden="true" className="map-pin-stem" />
          <span aria-hidden="true" className="map-pin-halo" />
        </button>
      );

      const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat(poi.lnglat)
        .addTo(map);

      markersRef.current.push({ marker, root, el });
    });
  }, [mapLoaded, markersDataStr, onPoiSelect]);

  // Keep the feet on their exact coordinates. Spread only colliding number
  // badges, so a restaurant and its neighbouring hotel can both be selected.
  const useJournalPins = Boolean(editorial);
  useEffect(() => {
    const map = mapInstance.current;
    if (!mapLoaded || !map || !useJournalPins) return;
    const separateBadges = () => {
      const width = map.getContainer().clientWidth;
      const badges = markersRef.current.map(({ marker, el }) => {
        const { x, y } = map.project(marker.getLngLat());
        return { x, y, el };
      }).sort((a, b) => a.x - b.x);
      const placed: {x: number; y: number}[] = [];
      for (const {x, y, el} of badges) {
        const overlaps = (cx: number) => placed.some(other => Math.abs(other.y - y) < 39 && Math.abs(other.x - cx) < 42);
        const offset = [0, 44, -44, 88, -88, 132, -132].find(dx =>
          x + dx > 20 && x + dx < width - 20 && !overlaps(x + dx)) ?? 0;
        placed.push({x:x + offset, y});
        el.style.setProperty('--badge-x', offset + 'px');
        el.style.setProperty('--stem-angle', Math.atan2(-offset, 24) + 'rad');
        const center = x + offset;
        el.dataset.labelSide = center > width/2 ? 'left' : 'right';
        const available = Math.max(center, width-center)-44;
        el.style.setProperty('--label-width', Math.max(90, Math.min(240,available))+'px');
        const halfWidth = Math.min(118, width/2-12);
        const clamped = Math.max(halfWidth+12, Math.min(width-halfWidth-12, center));
        el.style.setProperty('--label-shift', (clamped-center)+'px');
        el.dataset.crowded = String(badges.some(other => other.el !== el && Math.abs(other.x-x) < 85 && Math.abs(other.y-y) < 42));
      }
    };
    separateBadges();
    map.on('moveend', separateBadges);
    map.on('resize', separateBadges);
    return () => { map.off('moveend', separateBadges); map.off('resize', separateBadges); };
  }, [useJournalPins, mapLoaded, markersDataStr, onPoiSelect]);

  // 选中/悬停态同步：只写 data 属性与 z-index，绝不重建 Marker。
  useEffect(() => {
    markersRef.current.forEach(({ el }, index) => {
      const button = el.firstElementChild as HTMLElement | null;
      if (!button) return;
      const active = selectedPoiIndex === Number(el.dataset.sourceIndex ?? index);
      const hovered = showPoiInfo === Number(el.dataset.sourceIndex ?? index);
      button.setAttribute('data-active', active ? 'true' : 'false');
      button.setAttribute('data-hovered', hovered ? 'true' : 'false');
      el.style.zIndex = active ? '30' : '';
    });
  }, [selectedPoiIndex, showPoiInfo, markersDataStr]);

  const activeAlertCount = safetyInfo?.active_alerts?.length || 0;
  const isHighRisk = safetyInfo?.risk_level === 'HIGH';
  const targetCityName = destinationCity?.trim() || safetyInfo?.city || targetCityInfo?.name || (renderRoute.length > 0 ? '目标目的地' : '未定位目的地');
  const cityCoords: [number, number] = targetCityInfo?.lnglat ?? renderRoute[0]?.lnglat ?? [104.0665, 30.5722];
  // 👑 实时气象与路况摘要：从 SSE 真实数据派生，传入 3D 雷达而非使用写死占位
  const weatherCondition = weatherInfo?.condition ? String(weatherInfo.condition) : '天气待更新';
  const trafficSummary = (trafficInfo?.description || trafficInfo?.advice)
    ? String(trafficInfo.description || trafficInfo.advice)
    : '暂未获取路况，出发前请再确认';

  // 2.5D 透视沙盘：一次切换同步接管所有相机场次（初始化/fitBounds/flyTo 读
  // perspectiveRef），地图用 easeTo 平滑过渡到 50° 俯仰 + 轻微偏航。
  const applyMapPerspective = (on: boolean) => {
    setPerspectiveOn(on);
    perspectiveRef.current = on;
    const map = mapInstance.current;
    if (!map) return;
    try {
      map.easeTo({ pitch: on ? 50 : 0, bearing: on ? -16 : 0, duration: 900 });
    } catch {
      // 相机动画失败时保持当前视角即可，不影响路线与图钉。
    }
  };

  const retryMapTiles = () => {
    setTileRetrying(true);
    setTileError('');
    setTileFallback(false);
    tileFallbackRef.current = false;
    tileErrorCountRef.current = 0;
    setMapLoaded(false);
    setMapEngineError('');
    // Recreate the MapLibre instance so failed tile requests and stale
    // source caches cannot keep the blank state alive.
    setMapGeneration((generation) => generation + 1);
  };

  const studioVector = useStudioBasemap(mapLoaded ? mapInstance.current : null, studioAtmosphere?.season, studioMode);
  useStudioMap(mapLoaded ? mapInstance.current : null, studio, studioVector);

  return (
    <div className="map-visualizer-shell w-full h-full min-h-[320px] relative bg-slate-100 overflow-hidden">
      <div className="map-empty-surface absolute inset-0 pointer-events-none" aria-hidden="true" />
      <div ref={mapContainer} className="w-full h-full absolute inset-0" />
      {studioMode && studioAtmosphere && mapLoaded && mapInstance.current && <StudioMapAtmosphere map={mapInstance.current} {...studioAtmosphere}/>}
      {studioMode && studio && mapLoaded && mapInstance.current && <StudioMapInk map={mapInstance.current} options={studio} vector={studioVector}/>}

      {/* 👑 一块底图瓦片都没画出来时，用**离线示意图**兜底：不依赖网络，
          路线与编号仍然可读（之前这种情况就是一块空白）。 */}
      {!studioMode && (!basemapPainted || tileError) && (
        <RouteSchematicMap
          routes={activeNodes}
          scope={mapScope}
          activeDay={activeDay}
          dayNodeCount={dayNodes.length}
          allNodeCount={overviewNodes.length}
          phase={phase}
        />
      )}

      {/* 👑 顶部控制面板（包含图层、路况、WorldMonitor 状态卡与 3D 态势雷达切换按钮）。
          sm 及以上与左上返回按钮、右上动作条统一抬到 top-6 同一基线，实现左右水平对齐；
          宽度在 globals.css 中为右侧动作条预留车道，换行也不会遮挡。
          小屏（<640px）动作条占满首行，控制面板退到第二行避免重叠。
          毛玻璃材质只包裹 .map-control-group-primary（spatial-capsule），
          其余按钮各自成独立药丸，避免整条底板被拉宽、换行后下方留出大片空白。 */}
      {!editorial && !studioMode && <div className="map-control-dock absolute top-[8.5rem] left-4 right-auto sm:top-6 sm:left-[4.75rem] z-30 pointer-events-auto">
        <div className="map-control-group map-control-group-primary spatial-capsule">
        <button
          onClick={() => setMapStyle(prev => prev === 'normal' ? 'satellite' : 'normal')}
          className="bg-white/95 backdrop-blur-md px-3.5 py-2.5 rounded-xl border border-slate-200 text-slate-700 hover:text-orange-500 shadow-md flex items-center gap-1.5 text-xs font-bold transition-all shrink-0 cursor-pointer"
        >
          <MapIcon className="w-3.5 h-3.5" />
          <span>{mapStyle === 'normal' ? '卫星图' : '标准图'}</span>
        </button>

        <button
          onClick={() => setShowTraffic(!showTraffic)}
          className={`backdrop-blur-md px-3.5 py-2.5 rounded-xl border shadow-md flex items-center gap-1.5 text-xs font-bold transition-all shrink-0 cursor-pointer ${showTraffic ? 'bg-orange-500 border-orange-500 text-white' : 'bg-white/95 border-slate-200 text-slate-700 hover:text-orange-500'}`}
        >
          <Compass className="w-3.5 h-3.5" />
          <span>{showTraffic ? '关闭路况' : '实时路况'}</span>
        </button>

        {/* 👑 2.5D 透视沙盘开关：默认平面导航，开启后初始化/fitBounds/flyTo 全部带俯仰与偏航 */}
        <button
          onClick={() => applyMapPerspective(!perspectiveOn)}
          aria-pressed={perspectiveOn}
          title="在平面导航与 2.5D 透视沙盘之间切换"
          className={`backdrop-blur-md px-3.5 py-2.5 rounded-xl border shadow-md flex items-center gap-1.5 text-xs font-bold transition-all shrink-0 cursor-pointer ${perspectiveOn ? 'bg-orange-500 border-orange-500 text-white' : 'bg-white/95 border-slate-200 text-slate-700 hover:text-orange-500'}`}
        >
          <Box className="w-3.5 h-3.5" />
          <span>{perspectiveOn ? '平面导航' : '透视沙盘'}</span>
        </button>

        {/* 👑 方案 A 核心：3D 态势/安全雷达视角切换按钮。
            与「开始规划」同为入口按钮，但只保留一个实心橙主 CTA，
            这里改成白底橙字的强调态，避免同一栏两个橙色实心按钮互相抢焦点。 */}
        <button
          onClick={() => setShow3DGlobe(true)}
          title="以 3D 地球视角查看全球风险与安全态势（原「3D 态势雷达」）"
          className="bg-white/95 backdrop-blur-md text-orange-600 border border-orange-200 hover:bg-orange-50 hover:border-orange-300 px-3.5 py-2.5 rounded-xl shadow-md flex items-center gap-1.5 text-xs font-bold transition-all shrink-0 cursor-pointer"
        >
          <Globe2 className="w-3.5 h-3.5 text-orange-500" />
          <span>全球风险概览</span>
        </button>
        </div>

        {/* 👑 WorldMonitor 实时安全风控信息提示按钮 */}
        {safetyInfo && (
          <div className="relative map-control-group map-control-group-secondary">
            <button
              onClick={() => setShowSafetyCard(!showSafetyCard)}
              className={`backdrop-blur-md px-3.5 py-2.5 rounded-xl border shadow-md flex items-center gap-1.5 text-xs font-bold transition-all shrink-0 cursor-pointer ${
                isHighRisk 
                  ? 'bg-rose-500 border-rose-500 text-white animate-pulse' 
                  : activeAlertCount > 0 
                    ? 'bg-amber-500 border-amber-500 text-white' 
                    : 'bg-emerald-600 border-emerald-600 text-white'
              }`}
            >
              {isHighRisk ? <ShieldAlert className="w-3.5 h-3.5" /> : <ShieldCheck className="w-3.5 h-3.5" />}
              <span>{safetyInfo.cii_score !== undefined ? `风险指数 ${safetyInfo.cii_score}` : '实时风险'}</span>
              {activeAlertCount > 0 && (
                <span className="bg-white/20 text-white px-1.5 py-0.5 rounded-full text-[10px]">
                  {activeAlertCount}
                </span>
              )}
            </button>

            {/* 安全风控事件下钻面板 */}
            <AnimatePresence>
              {showSafetyCard && (
                <motion.div
                  initial={{ opacity: 0, y: 10, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 10, scale: 0.95 }}
                  className="absolute top-full mt-2 left-0 w-80 bg-slate-900/95 backdrop-blur-md text-white p-4 rounded-2xl shadow-2xl border border-slate-700 z-50"
                >
                  <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                    <div className="flex items-center gap-2">
                      <Activity className="w-4 h-4 text-orange-400" />
                      <span className="font-bold text-sm text-orange-400">实时风险提示</span>
                    </div>
                    <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                      isHighRisk ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30' : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                    }`}>
                      {safetyInfo.risk_level || 'SAFE'}
                    </span>
                  </div>

                  <div className="my-3 space-y-2 max-h-48 overflow-y-auto pr-1">
                    {safetyInfo.active_alerts && safetyInfo.active_alerts.length > 0 ? (
                      safetyInfo.active_alerts.map((alert, idx) => (
                        <div key={idx} className="bg-slate-800/80 p-2.5 rounded-xl border border-slate-700/80 text-xs">
                          <div className="flex items-center gap-1.5 font-bold text-amber-400 mb-1">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>{alert.title}</span>
                          </div>
                          <p className="text-[11px] text-slate-300 leading-relaxed">{alert.detail}</p>
                        </div>
                      ))
                    ) : (
                      <div className="text-xs text-slate-400 py-2 text-center flex items-center justify-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-emerald-400" />
                        <span>当前未检测到突发自然灾害或管制风险</span>
                      </div>
                    )}
                  </div>

                  {safetyInfo.safety_advice && (
                    <div className="pt-2 border-t border-slate-800 text-[11px] text-slate-300 flex items-start gap-1.5">
                      <Info className="w-3.5 h-3.5 text-orange-400 shrink-0 mt-0.5" />
                      <span>{safetyInfo.safety_advice}</span>
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {/* 实时路况开启时的官方颜色图例 */}
        <AnimatePresence>
          {showTraffic && (
            <motion.div 
              key="traffic-legend-card"
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              className="bg-white/95 backdrop-blur-md px-3 py-2 rounded-xl border border-slate-200 shadow-md flex items-center gap-3 text-[11px] font-bold text-slate-600"
            >
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shadow-xs"></span>畅通</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-amber-500 shadow-xs"></span>缓行</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-rose-500 shadow-xs"></span>拥堵</span>
            </motion.div>
          )}
        </AnimatePresence>

        {onWakeAgent && (
          <button 
            onClick={onWakeAgent} 
              className="bg-gradient-to-r from-orange-500 to-amber-500 text-white px-3.5 py-2.5 rounded-xl shadow-md border border-orange-400/30 flex items-center gap-1.5 text-xs font-bold transition-all shrink-0 cursor-pointer"
          >
            <MessageSquareText className="w-3.5 h-3.5" />
            <span>开始规划</span>
          </button>
        )}
      </div>

      }
      {studioMode && <div className="studio-zoom" role="group" aria-label="灵感地图缩放"><button aria-label="放大灵感地图" onClick={() => mapInstance.current?.zoomIn()}><Plus size={16}/></button><button aria-label="缩小灵感地图" onClick={() => mapInstance.current?.zoomOut()}><Minus size={16}/></button></div>}
      {editorial && <>
        <div className="editorial-map-tools" role="group" aria-label="地图操作">
          <button aria-label="放大地图" onClick={() => mapInstance.current?.zoomIn()}><Plus size={18} /></button>
          <button aria-label="缩小地图" onClick={() => mapInstance.current?.zoomOut()}><Minus size={18} /></button>
          <button aria-label="查看当天全部地点" onClick={() => {
            const map = mapInstance.current;
            if (!map || !renderRoute.length) return;
            const bounds = new maplibregl.LngLatBounds(); renderRoute.forEach(p => bounds.extend(p.lnglat));
            map.fitBounds(bounds, { absolutePadding: true, padding: cameraPadding(), maxZoom: 14, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 700 });
          }}><LocateFixed size={18} /></button>
          <button aria-label={mapStyle === 'normal' ? '切换卫星地图' : '切换标准地图'} onClick={() => setMapStyle(s => s === 'normal' ? 'satellite' : 'normal')}><MapIcon size={18} /></button>
        </div>
        <div className="editorial-map-caption"><Navigation size={13} />{validActualPath.length ? '行程路线 · 实际情况以导航为准' : '地点连线示意 · 出发时请使用导航'}</div>
      </>}

      {!mapLoaded && !tileError && !mapEngineError && (
        <div className="absolute top-4 sm:top-20 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 rounded-full bg-white/90 border border-slate-200 px-3 py-2 text-[11px] font-bold text-slate-600 shadow-md backdrop-blur" role="status">
          <RefreshCw className="w-3.5 h-3.5 text-orange-500 animate-spin" /> 正在连接地图服务…
        </div>
      )}

      {mapEngineError && (
        <div className="absolute inset-x-4 top-1/2 -translate-y-1/2 z-40 flex flex-col items-center gap-3 rounded-2xl bg-slate-950/90 text-white border border-rose-400/40 px-5 py-4 text-xs font-bold shadow-xl text-center" role="alert">
          <span>{mapEngineError}</span>
          <button onClick={retryMapTiles} disabled={tileRetrying} className="rounded-lg bg-orange-500 px-3 py-2 text-white disabled:opacity-60">重新加载地图</button>
        </div>
      )}

      {tileError && phase === 'decision' && (
        // 位置：小屏居中在顶部（控制条在 top-[8.5rem]，不会撞），sm 及以上靠右、
        // 压在地图右下侧 —— 左侧那一列是图层/路况/雷达/唤醒按钮，居中会正好压在它们上面。
        // 左下角更不行：归属 pill、绿色出行按钮、行程节点卡片条层层叠着（实测状态条会被卡片盖住）。
        <div className="map-tile-status absolute top-4 left-1/2 -translate-x-1/2 sm:top-20 sm:left-auto sm:right-4 sm:translate-x-0 z-40 flex items-center gap-2 rounded-xl bg-slate-950/90 text-slate-100 border border-amber-400/40 px-3 py-2.5 text-[11px] font-bold shadow-lg" role="status">
          <RefreshCw className={`w-3.5 h-3.5 text-amber-400 ${tileRetrying ? 'animate-spin' : ''}`} />
          <span className="min-w-0">{tileError}</span>
          <button onClick={retryMapTiles} disabled={tileRetrying} className="ml-auto shrink-0 text-amber-300 hover:text-white underline underline-offset-2 disabled:opacity-60">
            {tileRetrying ? '重试中…' : '重试'}
          </button>
        </div>
      )}

      {onExit && (
        <button 
          onClick={onExit} 
          className="absolute top-6 left-6 bg-white/95 backdrop-blur-md p-2.5 rounded-xl border border-slate-200 text-slate-700 hover:text-orange-500 shadow-md flex items-center justify-center z-10 pointer-events-auto transition-all hover:scale-105 cursor-pointer"
          title="返回上一页"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
      )}

      {/* 👑 方案 A 模态框：3D 态势/安全雷达沉浸式大屏 */}
      {show3DGlobe && createPortal(
        <WorldSafetyGlobe
          targetCity={targetCityName}
          cityCoords={cityCoords}
          routePoints={overviewNodes}
          initialDay={activeDay}
          safetyInfo={safetyInfo}
          weatherCondition={weatherCondition}
          trafficSummary={trafficSummary}
          onClose={() => setShow3DGlobe(false)}
        />, document.body
      )}
    </div>
  );
}
