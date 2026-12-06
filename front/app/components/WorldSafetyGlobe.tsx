'use client';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import Globe, { type GlobeMethods } from 'react-globe.gl';
import { Color, DirectionalLight, HemisphereLight, MeshStandardMaterial, Vector3 } from 'three';
import { X, Maximize2, Minimize2, Plus, Minus, RotateCcw, Globe2, Navigation, ChevronDown, Flower2, Sun, Leaf, Snowflake, Pause, Play, MapPin, ScanLine } from 'lucide-react';
import { fetchRiskSnapshot, fetchGlobalRiskSnapshots } from '../lib/riskSnapshot';
import { validLngLat } from '../lib/mapTiles';
import { useFocusTrap } from '../lib/useFocusTrap';
import { coneCorners } from '../lib/reliefGeometry';
import { GLOBE_SEASONS, globeAltitude } from '../lib/globeSeason';
import { SEASON_STORAGE_KEY, restoreSeasonPreferences } from '../lib/season';
import { useJourneySeason } from './JourneySeasonProvider';
import { useChinaGlobe } from './useChinaGlobe';
import { chinaFillColor, type ChinaFeature } from '../lib/chinaBoundaries';
import { GLOBAL_CITIES, type WorldSafetyGlobeProps, type SafetyInfo } from './reliefGlobeData';
import styles from './ReliefGlobe.module.css';
export type { SafetyInfo, SafetyAlert, RoutePoint } from './reliefGlobeData';
const ReliefRouteMap = dynamic(() => import('./ReliefRouteMap'), { ssr:false, loading:() => <div className={styles.empty}>正在铺开街道地图…</div> });
export default function WorldSafetyGlobe({ targetCity, cityCoords, initialDay = 1, routePoints = [], safetyInfo, weatherCondition, trafficSummary, onClose }: WorldSafetyGlobeProps) {
    const { season, enterSeason, story } = useJourneySeason();
    const palette = GLOBE_SEASONS[season];
    const SeasonIcon = { spring:Flower2, summer:Sun, autumn:Leaf, winter:Snowflake }[season];
    const [motion, setMotion] = useState(true), [paused, setPaused] = useState(false);
    const globe = useRef<GlobeMethods | undefined>(undefined), slice = useRef<HTMLElement>(null), host = useRef<HTMLDivElement>(null);
    const trap = useFocusTrap<HTMLDivElement>(true);
    const [size, setSize] = useState({ width: 1200, height: 800 });
    const [renderError, setRenderError] = useState(false);
    const [chinaView, setChinaView] = useState(false);
    const [ready, setReady] = useState(false), [expanded, setExpanded] = useState(false), [drawer, setDrawer] = useState(false), [index, setIndex] = useState(0), [day, setDay] = useState(initialDay);
    const mounted = useRef(false), globeDidLoad = useRef(false);
    const handleGlobeReady = useCallback(() => {
        // Kapsule can report cached textures before React attaches the ref.
        globeDidLoad.current = true;
        if (mounted.current) { setRenderError(false); setReady(true); }
    }, []);
    useEffect(() => {
        mounted.current = true;
        if (globeDidLoad.current) { setRenderError(false); setReady(true); }
        return () => { mounted.current = false; };
    }, []);
    const china=useChinaGlobe(globe,ready,palette.accent);
    const [region, setRegion] = useState('亚洲'), [loading, setLoading] = useState(false), [error, setError] = useState('');
    const base = validLngLat(cityCoords) ? cityCoords : routePoints.find(p => validLngLat(p.lnglat))?.lnglat;
    const [city, setCity] = useState({ name: targetCity, lng: base?.[0] ?? 104.07, lat: base?.[1] ?? 30.57 });
    const cityData = useMemo(() => [city], [city]);
    const cityLabel = useCallback((data: object) => {
        const name = (data as {name:string}).name;
        const anchor = document.createElement('div'), label = document.createElement('span');
        anchor.className = styles.globeMarker;
        anchor.setAttribute('role','img'); anchor.setAttribute('aria-label',`地球上的${name}`);
        const needle = document.createElementNS('http://www.w3.org/2000/svg','svg');
        needle.setAttribute('viewBox','0 0 34 42'); needle.setAttribute('aria-hidden','true');
        const addShape = (tag: string, attributes: Record<string,string>) => {
            const shape = document.createElementNS('http://www.w3.org/2000/svg',tag);
            Object.entries(attributes).forEach(([key,value])=>shape.setAttribute(key,value));
            needle.append(shape);
        };
        addShape('ellipse',{cx:'9',cy:'35',rx:'6',ry:'2',fill:'currentColor',opacity:'.16'});
        addShape('ellipse',{cx:'9',cy:'34',rx:'7',ry:'3',fill:'none',stroke:'currentColor','stroke-width':'.75',class:styles.markerHalo});
        addShape('path',{d:'M9 13 L18 4 H30',fill:'none',stroke:'currentColor','stroke-width':'.8',opacity:'.55'});
        addShape('path',{d:'M9 13 L15 21 L9 34 L3 21 Z',fill:'currentColor',stroke:'var(--paper)','stroke-width':'1.1','stroke-linejoin':'round'});
        addShape('path',{d:'M9 15 L13.5 21 L9 30 Z',fill:'#fff',opacity:'.26'});
        addShape('circle',{cx:'9',cy:'21',r:'1.5',fill:'var(--paper)'});
        label.className = styles.globeLabel; label.textContent = name; label.setAttribute('aria-hidden','true');
        anchor.append(needle,label); return anchor;
    }, []);
    const [snapshots, setSnapshots] = useState<Record<string, SafetyInfo>>({});
    const [cone, setCone] = useState<{
        x: number;
        y: number;
        a: {
            x: number;
            y: number;
        };
        b: {
            x: number;
            y: number;
        };
        opacity: number;
    } | null>(null);
    const dragging = useRef(false);
    const all = useMemo(() => city.name === targetCity ? routePoints : [], [routePoints, city.name, targetCity]);
    const days = useMemo(() => Array.from(new Set(all.map(p => p.day ?? 1))).sort((a, b) => a - b), [all]);
    const stops = useMemo(() => all.filter(p => (p.day ?? 1) === (days.includes(day) ? day : days[0])), [all, days, day]);
    const selected = stops[index];
    const snapshot = snapshots[city.name] ?? (city.name === targetCity ? safetyInfo : undefined);
    const score = snapshot?.cii_score;
    const level = snapshot?.risk_level ?? (typeof score === 'number' ? (score >= 60 ? 'HIGH' : score >= 30 ? 'MEDIUM' : 'LOW') : undefined);
    const levelName = level === 'HIGH' ? '高风险' : level === 'MEDIUM' ? '中风险' : level === 'LOW' ? '低风险' : '待评估';
    const uniforms = useMemo(() => ({ reliefLand:{ value:new Color('#eadfd0') }, reliefSea:{ value:new Color('#afc9c3') } }), []);
    const material = useMemo(() => {
        const m = new MeshStandardMaterial({ color: '#ffffff', roughness: .92, metalness: .025, bumpScale: 1.5 });
        m.onBeforeCompile = shader => {
            Object.assign(shader.uniforms, uniforms);
            shader.fragmentShader = 'uniform vec3 reliefLand; uniform vec3 reliefSea;\n' + shader.fragmentShader;
            shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
     vec3 sampleColor = diffuseColor.rgb;
     float oceanMask = smoothstep(0.005, 0.035, sampleColor.b - max(sampleColor.r, sampleColor.g));
     float detail = dot(sampleColor, vec3(0.2126, 0.7152, 0.0722));
     diffuseColor.rgb = mix(reliefLand * (0.93 + detail * 0.1), reliefSea, oceanMask);
`);
        };
        return m;
    }, [uniforms]);
    useEffect(() => {
        const g=globe.current;
        if (!g || !ready) return;
        const renderer=g.renderer(); renderer.setPixelRatio(Math.min(devicePixelRatio,2));
        for (const texture of [material.map,material.bumpMap]) {
            if (texture) { texture.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy()); texture.needsUpdate=true; }
        }
        g.controls().autoRotate=false; g.controls().enableDamping=true;
        g.controls().minDistance=180; g.controls().maxDistance=900;
    },[ready,material]);
    useEffect(() => {
        uniforms.reliefLand.value.set(palette.land); uniforms.reliefSea.value.set(palette.sea);
        const g = globe.current;
        if (!g || !ready) return;
        const key = new DirectionalLight(palette.light, 2.7); key.position.set(-170, 150, 140);
        const rim = new DirectionalLight(palette.sky, .7); rim.position.set(160, 40, -100);
        g.lights([key, new HemisphereLight(palette.sky, '#b2b0a8', 1.4), rim]);
    }, [palette, ready, uniforms]);
    useEffect(() => {
        try { setMotion(restoreSeasonPreferences(localStorage.getItem(SEASON_STORAGE_KEY)).motionEnabled); } catch { /* Optional visual preference. */ }
        const media = matchMedia('(prefers-reduced-motion: reduce)');
        const update = () => setPaused(document.hidden || media.matches);
        update(); media.addEventListener('change', update); document.addEventListener('visibilitychange', update);
        return () => { media.removeEventListener('change', update); document.removeEventListener('visibilitychange', update); };
    }, []);
    useEffect(() => { if (!ready) return; if (document.hidden || expanded) globe.current?.pauseAnimation(); else globe.current?.resumeAnimation(); }, [paused, ready, expanded]);
    useEffect(() => () => material.dispose(), [material]);
    useEffect(() => { if (ready)
        return; const t = setTimeout(() => setRenderError(true), 12000); return () => clearTimeout(t); }, [ready]);
    useEffect(() => { const canvas = host.current?.querySelector('canvas'); if (!canvas)
        return; const lost = () => setRenderError(true); canvas.addEventListener('webglcontextlost', lost); return () => canvas.removeEventListener('webglcontextlost', lost); }, [ready]);
    useEffect(() => {
        const saved = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        const resize = () => setSize({ width: innerWidth, height: innerHeight });
        resize();
        const key = (e: KeyboardEvent) => { if (e.key === 'Escape') {
            if (expanded)
                setExpanded(false);
            else if (chinaView)
                setChinaView(false);
            else
                onClose();
        } };
        addEventListener('resize', resize);
        addEventListener('keydown', key);
        return () => { document.body.style.overflow = saved; removeEventListener('resize', resize); removeEventListener('keydown', key); };
    }, [onClose, expanded, chinaView]);
    useEffect(() => { setIndex(0); }, [day, city.name]);
    useEffect(() => {
        let cancelled = false;
        const refresh = async () => {
            setLoading(true);
            setError('');
            try {
                const result = city.name === targetCity ? await fetchRiskSnapshot(city.name, { coordinate: [city.lng, city.lat], baseline: safetyInfo }) : (await fetchGlobalRiskSnapshots([{ city: city.name, coordinate: [city.lng, city.lat] }])).results.find(r => r.city === city.name)?.snapshot;
                if (!cancelled) {
                    if (result)
                        setSnapshots(prev => ({ ...prev, [city.name]: result as SafetyInfo }));
                    else
                        setError('暂无可用风险快照');
                }
            }
            catch {
                if (!cancelled)
                    setError('风险数据暂不可达，请稍后重试');
            }
            finally {
                if (!cancelled)
                    setLoading(false);
            }
        };
        void refresh();
        const timer = setInterval(refresh, 30000);
        return () => { cancelled = true; clearInterval(timer); };
    }, [city, targetCity, safetyInfo]);
    useEffect(() => { if (ready)
        globe.current?.pointOfView({ lat: chinaView ? 27 : city.lat, lng: chinaView ? 105 : city.lng, altitude: globeAltitude(size.width,size.height) }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 800); }, [city, ready, size.width, size.height, chinaView]);
    useEffect(() => {
        if (!ready)
            return;
        let raf = 0, last = 0;
        const update = (time: number) => {
            raf = requestAnimationFrame(update);
            if (time - last < 32 || document.hidden)
                return;
            last = time;
            const g = globe.current, r = slice.current?.getBoundingClientRect(), canvas = host.current?.querySelector('canvas')?.getBoundingClientRect();
            if (!g || !r || !canvas || expanded || chinaView || size.width < 720) {
                setCone(null);
                return;
            }
            const p = g.getCoords(city.lat, city.lng,.008), world = new Vector3(p.x, p.y, p.z), camera = g.camera();
            const dot = world.clone().normalize().dot(camera.position.clone().sub(world).normalize());
            const opacity = Math.max(0, Math.min(1, (dot - .05) / .25)) * (dragging.current ? .45 : 1);
            const screen = g.getScreenCoords(city.lat, city.lng,.008), anchor = { x: screen.x + canvas.left, y: screen.y + canvas.top };
            const corners = coneCorners(anchor, r);
            const next = opacity > .01 && corners ? { ...anchor, a: corners[0], b: corners[1], opacity } : null;
            setCone(previous => {
                if (!previous || !next) return next;
                const unchanged = Math.abs(previous.x-next.x)<.3 && Math.abs(previous.y-next.y)<.3 && Math.abs(previous.a.x-next.a.x)<.3 && Math.abs(previous.a.y-next.a.y)<.3 && Math.abs(previous.b.x-next.b.x)<.3 && Math.abs(previous.b.y-next.b.y)<.3 && Math.abs(previous.opacity-next.opacity)<.01;
                return unchanged ? previous : next;
            });
        };
        raf = requestAnimationFrame(update);
        return () => cancelAnimationFrame(raf);
    }, [ready, city, expanded, size.width, chinaView]);
    const focusCity = (next: typeof city) => { setCity(next); setDay(1); setDrawer(false); setChinaView(false); };
    const cityList = GLOBAL_CITIES.filter(c => region === '亚洲' ? c.regionGroup.includes('ASIA') || c.regionGroup === 'MIDDLE_EAST' : region === '欧洲' ? c.regionGroup.includes('EUROPE') : region === '美洲' ? c.regionGroup.includes('AMERICA') : ['AFRICA', 'OCEANIA'].includes(c.regionGroup)).slice(0, 7);
    if (typeof document === 'undefined')
        return null;
    return createPortal(<div ref={trap} role="dialog" aria-modal="true" aria-label="四季地球仪" className={styles.root} data-season={season} data-expanded={expanded} data-china-view={chinaView} data-motion={motion && !paused && !expanded}>
      <div className={styles.ambient} aria-hidden="true"><div/><div/></div>
      <div className={styles.particles} aria-hidden="true">{Array.from({length:season === 'winter' ? 38 : 18}, (_, i) => <span key={`${season}-${i}`} style={{left:`${(i * 37 + 7) % 100}%`, '--delay':`${-(i * 1.7)}s`, '--duration':`${14 + i % 9 * 2}s`, '--drift':`${(i % 2 ? 1 : -1) * (30 + i % 5 * 18)}px`, '--size':`${3 + i % 5 * 1.2}px`} as React.CSSProperties}>{season === 'winter' && i % 5 === 0 ? <Snowflake size={13} strokeWidth={1}/> : null}</span>)}</div>
      <header className={styles.header}>
        <div className={styles.brand}><span className={styles.seasonLogo}><SeasonIcon size={23} strokeWidth={1.3}/></span><div><strong>OmniRoute</strong><small>四季山河 · 每一种出发都值得期待</small></div></div>
        <div className={styles.headerRight}><button className={styles.drawerButton} onClick={() => setDrawer(!drawer)} aria-expanded={drawer}>看看其他城市</button><span className={styles.seasonBadge}><SeasonIcon size={14}/>{story.name} · {story.title}</span><button className={styles.motionToggle} onClick={() => setMotion(!motion)} aria-label={motion ? '关闭季节动效' : '开启季节动效'} aria-pressed={motion}>{motion ? <Pause size={14}/> : <Play size={14}/>}</button><button className={styles.close} onClick={onClose} aria-label="关闭地球仪"><X size={19}/></button></div>
      </header>
      <div className={styles.hero}><p>{story.english} <span>/</span> {chinaView ? '中国 · 山河全景' : `山河来信 · ${story.edition}`}</p><h1>{chinaView ? '山河辽阔，处处值得。' : palette.title}</h1><span>{chinaView ? '从高原到海岸，收藏下一次出发的向往' : palette.subtitle}</span></div>
      <div className={`${styles.stage} ${expanded ? styles.blurred : ''}`} ref={host} onPointerDown={() => { dragging.current = true; }} onPointerUp={() => { dragging.current = false; }} onPointerCancel={() => { dragging.current = false; }} onPointerLeave={() => { dragging.current = false; }}>
        <div className={styles.shadow}/>{renderError && <p className={styles.renderError} role="status">地球暂时无法显示，仍可查看当地地图和行程。</p>}
        <Globe ref={globe} width={size.width} height={size.height} globeOffset={size.width >= 1120 ? [-size.width * .065, size.height * .025] : size.width >= 720 ? [size.width * .055, size.height * .04] : [0, -size.height * .1]} globeMaterial={material} globeImageUrl="/globe/earth-surface.jpg" bumpImageUrl="/globe/earth-topology.png" globeCurvatureResolution={1.5} showAtmosphere atmosphereColor={palette.sky} atmosphereAltitude={.12} backgroundColor="rgba(0,0,0,0)" animateIn={false}
          onGlobeReady={handleGlobeReady}
          pointsData={GLOBAL_CITIES} pointLat="lat" pointLng="lng" pointRadius={.12} pointAltitude={.002} pointColor={() => palette.accent} pointLabel="name" onPointClick={p => { const c = p as typeof city; focusCity({name:c.name,lat:c.lat,lng:c.lng}); }}
          htmlElementsData={cityData} htmlLat="lat" htmlLng="lng" htmlAltitude={.008} htmlElement={cityLabel}
          polygonsData={china.features} polygonAltitude={.0015} polygonCapCurvatureResolution={2} polygonSideColor={()=>'rgba(0,0,0,0)'} polygonStrokeColor={()=>false} polygonCapColor={feature=>chinaFillColor(palette.accent,(feature as ChinaFeature).properties.adcode==='100000_JD')} polygonsTransitionDuration={0}
        />
      </div>
      <svg className={styles.optics} width={size.width} height={size.height} aria-hidden="true">{cone && <g opacity={cone.opacity}><defs><linearGradient id="relief-cone" gradientUnits="userSpaceOnUse" x1={cone.x} y1={cone.y} x2={(cone.a.x + cone.b.x) / 2} y2={(cone.a.y + cone.b.y) / 2}><stop stopColor="var(--accent)" stopOpacity=".13"/><stop offset="1" stopColor="var(--accent)" stopOpacity=".01"/></linearGradient></defs><path d={`M${cone.x},${cone.y} L${cone.a.x},${cone.a.y} L${cone.b.x},${cone.b.y} Z`} fill="url(#relief-cone)"/><path d={`M${cone.a.x},${cone.a.y} L${cone.x},${cone.y} L${cone.b.x},${cone.b.y}`} fill="none" stroke="var(--accent)" strokeOpacity=".16" strokeWidth=".75"/></g>}</svg>
      <aside className={styles.journal} aria-label="目的地出行信息"><p className={styles.kicker}><MapPin size={13}/>目的地手记<span>01 / EXPLORE</span></p><div className={styles.card}>
        <div className={styles.cityTitle}><h2>{city.name}</h2><span data-level={level}>{levelName}</span></div><p className={styles.coordinates}>{Math.abs(city.lat).toFixed(2)}° {city.lat < 0 ? 'S' : 'N'} · {Math.abs(city.lng).toFixed(2)}° {city.lng < 0 ? 'W' : 'E'}</p>
        <section><small>出行风险参考</small><div className={styles.score}><strong>{typeof score === 'number' ? score.toFixed(1) : '—'}</strong><span>{levelName}<small>{loading ? '正在更新' : snapshot ? (snapshot.is_estimated ? '仅供参考 · 估算' : '已获取来源数据') : '暂无可靠数据'}</small></span></div><p>{snapshot?.safety_advice ?? '暂未获取足够信息，出发前请确认当地天气与安全提醒。'}</p></section>
        <section className={styles.weather}><SeasonIcon size={18} strokeWidth={1.3}/><div><small>天气与出行</small><p>{city.name === targetCity ? weatherCondition || '天气待更新' : '天气待更新'}</p><p>{city.name === targetCity ? trafficSummary || '路况待更新' : '路况待更新'}</p></div></section>
        <section className={styles.selectedStop}><small>正在看 · 第 {selected ? String(index + 1).padStart(2, '0') : '—'} 站</small><h3>{selected?.name ?? '还没有安排地点'}</h3><p>{selected?.desc || '在右侧地图选一个地方，慢慢了解下一站。'}</p>{selected?.time && <span>{selected.time}</span>}</section>
        <details><summary>哪些方面需要留意<ChevronDown size={12}/></summary>{([['治安',snapshot?.crime_score],['天气',snapshot?.weather_score],['当地局势',snapshot?.political_score],['健康卫生',snapshot?.health_score],['交通',snapshot?.traffic_score]] as const).map(([name,value]) => <p key={name}>{name} · {typeof value === 'number' ? value.toFixed(1) : '暂无数据'}</p>)}</details>
        <details><summary>数据来源与更新时间<ChevronDown size={12}/></summary><p>{snapshot?.source || '暂无来源'}{snapshot?.risk_ts ? ` · ${new Date(snapshot.risk_ts).toLocaleString('zh-CN')}` : ''}</p>{snapshot?.active_alerts?.map((a,i) => <p key={i}>{a.title}：{a.detail}</p>)}</details>{error && <p className={styles.dataNote} role="status">{error}</p>}
      </div></aside>
      <aside className={`${styles.reference} ${drawer ? styles.open : ''}`} aria-label="全球城市参考"><p className={styles.kicker}><Globe2 size={13}/>把目光放远一点</p><div className={styles.card}><h3>下一站，会是哪里？</h3><div className={styles.tabs}>{['亚洲','欧洲','美洲','其他'].map(r => <button key={r} aria-pressed={r===region} onClick={() => setRegion(r)}>{r}</button>)}</div><div className={styles.cityChoices}>{cityList.map(c => <button key={c.name} className={styles.cityRow} aria-pressed={c.name===city.name} onClick={() => focusCity(c)}><span>{c.name}</span><small>{snapshots[c.name]?.cii_score?.toFixed(1) ?? '待了解'}<span>↗</span></small></button>)}</div><button className={styles.homeCity} onClick={() => focusCity({name:targetCity,lat:base?.[1] ?? 30.57,lng:base?.[0] ?? 104.07})}>回到 {targetCity} 的旅程 <Navigation size={12}/></button></div></aside>
      <section ref={slice} className={`${styles.slice} ${expanded ? styles.expanded : ''}`} aria-label="当地行程地图"><div className={styles.sliceInner}>
        <header><div className={styles.sliceTitle}><MapPin size={16}/><span><strong>{city.name} · 一路风景</strong><small>{expanded ? '街巷、河流与每一站，都在这里' : '从世界，走进一座城'}</small></span></div><div><select aria-label="行程日期" value={days.includes(day) ? day : days[0] ?? 1} onChange={e => setDay(Number(e.target.value))}>{(days.length ? days : [1]).map(d => <option key={d} value={d}>第 {d} 天 · {all.filter(p => (p.day ?? 1) === d).length} 站</option>)}</select><button onClick={() => setExpanded(!expanded)} aria-label={expanded ? '收起当地地图' : '展开当地地图'}>{expanded ? <Minimize2 size={17}/> : <Maximize2 size={17}/>}</button></div></header>
        <ReliefRouteMap stops={stops} selectedIndex={index} onSelect={setIndex} season={season} expanded={expanded} center={[city.lng,city.lat]}/>
        {stops.length > 0 ? <div className={styles.nodeList} aria-label="当天行程地点">{stops.map((p,i) => <button key={i} aria-pressed={index===i} onClick={() => setIndex(i)}><span>{String(i+1).padStart(2,'0')}</span>{p.name}</button>)}</div> : <p className={styles.noStops}>这座城市还没有安排地点，可以先在地图上逛逛。</p>}
      </div></section>
      <footer className={styles.footer}><div className={styles.seasons} role="group" aria-label="地球仪四季主题">{([['spring','春',Flower2],['summer','夏',Sun],['autumn','秋',Leaf],['winter','冬',Snowflake]] as const).map(([id,name,Icon]) => <button key={id} aria-pressed={season===id} aria-label={`${name}季地球仪`} onClick={() => enterSeason(id)}><Icon size={15} strokeWidth={1.5}/><span>{name}</span></button>)}</div><p>四季氛围随旅程同步 <span>· 非当地实时天气</span></p></footer>
      <div className={styles.chinaTools}><button onClick={()=>{setChinaView(v=>!v);setDrawer(false);}} aria-pressed={chinaView} aria-label={chinaView ? '返回目的地路线' : '查看中国完整地图'}><ScanLine size={16}/><span>{chinaView ? '返回目的地路线' : '看中国全貌'}</span><span>{chinaView ? '↙' : '↗'}</span></button><p>{china.error ? '版图未能加载，请刷新重试' : china.loaded ? '中国版图 · 边界与岛屿' : '正在载入中国版图…'}<a href="https://help.aliyun.com/zh/datav/datav-7-0/user-guide/datav-geoatlas-widgets/" target="_blank" rel="noreferrer">来源</a></p></div>
      <div className={styles.globeHint}><Navigation size={12}/>拖动探索世界 · 滚轮拉近远方</div>
      <div className={styles.zoom}><button aria-label="复位地球" onClick={() => globe.current?.pointOfView({lat:chinaView ? 27 : city.lat,lng:chinaView ? 105 : city.lng,altitude:globeAltitude(size.width,size.height)}, paused ? 0 : 700)}><RotateCcw size={16}/></button>{[1,-1].map(d => <button key={d} aria-label={d===1 ? '放大地球' : '缩小地球'} onClick={() => { const g=globe.current; if(g) g.pointOfView({altitude:Math.max(.8,Math.min(8,g.pointOfView().altitude-d*.25))},paused ? 0 : 250); }}>{d===1 ? <Plus size={16}/> : <Minus size={16}/>}</button>)}</div>
    </div>, document.body);
}
