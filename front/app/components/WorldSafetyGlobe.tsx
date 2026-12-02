"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  BookOpen,
  ChevronDown,
  Compass,
  Globe2,
  Layers,
  MapPin,
  Navigation,
  ShieldAlert,
  Sun,
  X,
} from "lucide-react";
import { fetchRiskSnapshot } from "../lib/riskSnapshot";
import {
  GLOBAL_CITIES,
  riskLevelOf,
  levelText,
  globeDirectory,
} from "../lib/globeCities";
import { parseCostNumber } from "../lib/radarTheme";
import { useFocusTrap } from "../lib/useFocusTrap";
import { validLngLat } from "../lib/mapTiles";
import { useJourneySeason } from "./JourneySeasonProvider";
import RiskRadarChart from "./RiskRadarChart";
import AtlasGlobe, { type AtlasPin } from "./AtlasGlobe";
import AtlasCities from "./AtlasCities";
import styles from "./WorldSafetyGlobe.module.css";

export interface SafetyAlert {
  type: string;
  level: "LOW" | "MEDIUM" | "HIGH";
  title: string;
  detail: string;
  position?: [number, number];
}

export interface SafetyInfo {
  city?: string;
  cii_score?: number;
  risk_level?: "LOW" | "MEDIUM" | "HIGH";
  active_alerts?: SafetyAlert[];
  safety_advice?: string;
  cii_decomposition?: { dimensions?: Record<string, { score?: number }> };
  crime_score?: number;
  weather_score?: number;
  political_score?: number;
  health_score?: number;
  traffic_score?: number;
  source?: string;
  is_estimated?: boolean;
  risk_ts?: number;
  signal_sources?: Record<
    string,
    {
      provider?: string;
      available?: boolean;
      estimated?: boolean;
      retrieved_at?: string | number;
    }
  >;
}

export interface RoutePoint {
  name: string;
  lnglat: [number, number];
  desc?: string;
  time?: string;
  transport?: string;
  cost?: string;
  tags?: string[];
  riskScore?: number;
}

interface WorldSafetyGlobeProps {
  targetCity: string;
  cityCoords?: [number, number];
  originCoords?: [number, number];
  routePoints?: RoutePoint[];
  safetyInfo?: SafetyInfo;
  weatherCondition?: string;
  trafficSummary?: string;
  onClose: () => void;
}

const inks = {
  spring: "#a63f56",
  summer: "#1b6b5a",
  autumn: "#c05a2b",
  winter: "#5a4f96",
};
const dimensionNames = {
  crime: "治安",
  weather: "气象",
  political: "政治",
  health: "卫生",
  traffic: "交通",
} as const;
const noRoute: RoutePoint[] = [];

export default function WorldSafetyGlobe({
  targetCity,
  cityCoords,
  originCoords,
  routePoints = noRoute,
  safetyInfo,
  weatherCondition,
  trafficSummary,
  onClose,
}: WorldSafetyGlobeProps) {
  const { season, story } = useJourneySeason();
  const accent = inks[season];
  const dialog = useFocusTrap<HTMLDivElement>(true);
  const route = useMemo(
    () => routePoints.filter((p) => validLngLat(p.lnglat)),
    [routePoints],
  );
  const center = validLngLat(cityCoords) ? cityCoords : route[0]?.lnglat;
  const [lng, lat] = center ?? [104.0665, 30.5722];
  const destination = useMemo(() => {
    const nearby = GLOBAL_CITIES.reduce((best, city) => {
      const distance = (c: typeof city) =>
        Math.sin(((c.lat - lat) * Math.PI) / 360) ** 2 +
        Math.cos((lat * Math.PI) / 180) *
          Math.cos((c.lat * Math.PI) / 180) *
          Math.sin(((c.lng - lng) * Math.PI) / 360) ** 2;
      return distance(city) < distance(best) ? city : best;
    });
    const region = GLOBAL_CITIES.find((c) => c.name === targetCity) ?? nearby;
    return { ...region, name: targetCity, lat, lng };
  }, [targetCity, lat, lng]);
  const directory = useMemo(() => globeDirectory(destination), [destination]);
  const [live, setLive] = useState(safetyInfo);
  const [receivedAt, setReceivedAt] = useState<number | null>(
    safetyInfo ? Date.now() : null,
  );
  const [index, setIndex] = useState(0);
  const [focus, setFocus] = useState<{
    lat: number;
    lng: number;
    close: boolean;
  } | null>(null);
  const [global, setGlobal] = useState(false);
  const [layers, setLayers] = useState({
    route: true,
    context: true,
    signal: true,
  });
  const [mobilePanel, setMobilePanel] = useState<"note" | "cities">("note");
  const [selectedCity, setSelectedCity] = useState(targetCity);
  const [inspect, setInspect] = useState<{ name: string } | null>(null);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", handleKey);
    };
  }, [onClose]);

  useEffect(() => {
    let active = true;
    setLive(safetyInfo);
    setReceivedAt(safetyInfo ? Date.now() : null);
    const refresh = async () => {
      try {
        const next = await fetchRiskSnapshot(targetCity, {
          coordinate: [lng, lat],
          baseline: safetyInfo,
        });
        if (active && next) {
          setLive((prev) => ({ ...prev, ...next }));
          setReceivedAt(Date.now());
        }
      } catch {
        /* Retain the most recent successful snapshot. */
      }
    };
    void refresh();
    const timer = setInterval(refresh, 30_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [targetCity, lng, lat, safetyInfo]);

  const level = riskLevelOf(live);
  const score =
    typeof live?.cii_score === "number" && Number.isFinite(live.cii_score)
      ? live.cii_score
      : null;
  const stamp = Number(live?.risk_ts) > 0 ? Number(live?.risk_ts) : receivedAt;
  const updated = stamp
    ? new Date(stamp).toLocaleTimeString("zh-CN", { hour12: false })
    : null;
  const alerts = live?.active_alerts ?? [];
  const dimensions = (
    Object.keys(dimensionNames) as (keyof typeof dimensionNames)[]
  ).flatMap((key) => {
    const value =
      live?.[`${key}_score`] ??
      live?.cii_decomposition?.dimensions?.[key]?.score;
    return typeof value === "number" && Number.isFinite(value)
      ? [
          {
            label: dimensionNames[key],
            score: value,
            color:
              value >= 60 ? "#9b4650" : value >= 30 ? "#986b35" : "#537765",
          },
        ]
      : [];
  });
  const activeIndex = Math.min(index, Math.max(0, route.length - 1));
  const focusStop = useCallback(
    (n: number) => {
      setIndex(n);
      const stop = route[n];
      setFocus({
        lng: stop?.lnglat[0] ?? lng,
        lat: stop?.lnglat[1] ?? lat,
        close: true,
      });
      setSelectedCity(targetCity);
    },
    [route, lng, lat, targetCity],
  );

  const inspectCity = useCallback(
    (name: string) => {
      const city = directory.find((c) => c.name === name);
      if (!city) return;
      setSelectedCity(name);
      setFocus({ lat: city.lat, lng: city.lng, close: false });
      setInspect({ name });
      setMobilePanel("cities");
    },
    [directory],
  );

  const pins = useMemo(() => {
    const result: AtlasPin[] = [];
    if (global)
      directory
        .filter((c) => c.name !== targetCity)
        .forEach((c) => result.push({ ...c, kind: "city" }));
    if (layers.context && !global)
      GLOBAL_CITIES.filter(
        (c) =>
          c.name !== targetCity &&
          Math.abs(c.lat - lat) < 15 &&
          Math.abs(c.lng - lng) < 20,
      )
        .slice(0, 8)
        .forEach((c) => result.push({ ...c, kind: "context" }));
    if (layers.signal)
      route
        .filter((p) => (p.riskScore ?? 0) > 0)
        .forEach((p) => {
          result.push({
            name: p.name + " · 风险信号",
            lng: p.lnglat[0],
            lat: p.lnglat[1],
            kind: "signal",
            color: "#b77345",
          });
        });
    if (layers.route) {
      if (!route.length && center)
        result.push({ lng, lat, name: targetCity, index: 0, kind: "route" });
      route.forEach((p, n) =>
        result.push({
          lng: p.lnglat[0],
          lat: p.lnglat[1],
          name: p.name,
          index: n,
          kind: "route",
        }),
      );
    }
    return result;
  }, [route, layers, global, directory, targetCity, lat, lng, center]);

  const advice =
    live?.safety_advice ||
    (level
      ? {
          LOW: "整体风险偏低，可以按计划出行。",
          MEDIUM: "出行前请留意沿途天气与路况提示。",
          HIGH: "建议避开高风险时段与区域，必要时调整行程。",
        }[level]
      : "暂无足够情报，出发前请确认沿途天气与安全信息。");
  const showGlobal = () => {
    setGlobal((v) => !v);
    setFocus(null);
    setSelectedCity(targetCity);
  };
  const totalCost = route.reduce((sum, p) => sum + parseCostNumber(p.cost), 0);
  const locationName =
    targetCity === "武威" || targetCity === "武威市"
      ? lat > 37.6 && lat < 38.2 && lng > 102.3 && lng < 103
        ? "武威 · 凉州"
        : targetCity
      : targetCity;

  return createPortal(
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label="全球风险地图"
      className={styles.atlas}
      data-season={season}
      data-panel={mobilePanel}
      style={{ "--ink": accent } as CSSProperties}
    >
      <header className={styles.mast}>
        <div className={styles.brand}>
          <Compass aria-hidden="true" />
          山海行迹
          <span />
          典藏地球仪
        </div>
        <div className={styles.mastEnd}>
          <span>{story.name}季观测</span>
          <button onClick={onClose} aria-label="关闭全球风险视图" title="关闭">
            <X />
          </button>
        </div>
      </header>
      <AtlasGlobe
        center={[lng, lat]}
        origin={validLngLat(originCoords) ? originCoords : undefined}
        route={route}
        pins={pins}
        index={activeIndex}
        focus={focus}
        global={global}
        accent={accent}
        routeVisible={layers.route}
        onGlobal={showGlobal}
        onRoute={focusStop}
        onCity={inspectCity}
      />

      <nav className={styles.mobileNav} aria-label="切换手记面板">
        <button
          aria-pressed={mobilePanel === "note"}
          onClick={() => setMobilePanel("note")}
        >
          <BookOpen />
          风险手记
        </button>
        <button
          aria-pressed={mobilePanel === "cities"}
          onClick={() => setMobilePanel("cities")}
        >
          <Globe2 />
          全球观测
        </button>
      </nav>
      <section className={styles.noteWing} aria-label="目的地风险手记">
        <h2 className={styles.wingTitle}>
          <BookOpen />
          {targetCity}风险手记
        </h2>
        <div className={styles.paper}>
          <div className={styles.place}>
            <div>
              <h3>{locationName}</h3>
              {center && (
                <p className={styles.coords}>
                  <MapPin />
                  {Math.abs(lat).toFixed(2)}°{lat < 0 ? "S" : "N"} &nbsp;{" "}
                  {Math.abs(lng).toFixed(2)}°{lng < 0 ? "W" : "E"}
                </p>
              )}
            </div>
            <span className={styles.seal} data-level={level}>
              {level === "LOW"
                ? "安全区间"
                : level
                  ? levelText[level]
                  : "待评估"}
            </span>
          </div>
          <div className={styles.metric}>
            <div>
              <small>综合风险指数</small>
              <strong>{score?.toFixed(1) ?? "—"}</strong>
            </div>
            <div className={styles.metricSide}>
              <b>{level ? levelText[level] : "风险待评估"}</b>
              <div className={styles.scale}>
                {score !== null && (
                  <i
                    style={{ left: Math.max(0, Math.min(100, score)) + "%" }}
                  />
                )}
              </div>
              <small>
                {live?.is_estimated ? "估算值 · " : ""}
                {updated ? updated.slice(0, 5) + " 更新" : "等待快照"}
              </small>
            </div>
          </div>
          <p className={styles.advice}>{advice}</p>
          <div className={styles.reading}>
            <Sun />
            <div>
              <b>沿途气候</b>
              <p>{weatherCondition || "暂无供应商天气数据"}</p>
            </div>
          </div>
          <div className={styles.reading}>
            <Activity />
            <div>
              <b>路况监测</b>
              <p>{trafficSummary || "暂无供应商路况数据"}</p>
            </div>
          </div>
          <div className={styles.itinerary}>
            <details>
              <summary tabIndex={0}>
                <span>
                  Route Node <b>{route.length}</b>
                </span>
                <ChevronDown aria-label="路线详情" />
              </summary>
              <div className={styles.routeDetails}>
                {route.length ? (
                  <>
                    <small>节点费用合计 ¥{totalCost}</small>
                    {route.map((p, n) => (
                      <button
                        key={n}
                        onClick={() => focusStop(n)}
                        aria-pressed={activeIndex === n}
                      >
                        <b>
                          {n + 1}. {p.name}
                        </b>
                        <small>
                          {[p.time, p.cost, p.transport, p.tags?.join(" · ")]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                        {p.desc && <small>{p.desc}</small>}
                      </button>
                    ))}
                  </>
                ) : (
                  <small>暂无路线节点</small>
                )}
              </div>
            </details>
            {route.length > 0 && (
              <div className={styles.axis}>
                <small>起点</small>
                <div>
                  {route.map((p, n) => (
                    <button
                      key={n}
                      aria-label={`定位第${n + 1}站：${p.name}`}
                      title={p.name}
                      aria-pressed={n === activeIndex}
                      onClick={() => focusStop(n)}
                    />
                  ))}
                </div>
                <small>终点</small>
              </div>
            )}
            <p>
              {targetCity} · {route.length} 个节点 · {alerts.length} 条活跃告警
            </p>
          </div>
          <details className={styles.sources}>
            <summary tabIndex={0}>
              <Layers />
              图层与数据来源
              <ChevronDown />
            </summary>
            <div className={styles.sourceBody}>
              <div className={styles.switches}>
                {(["route", "context", "signal"] as const).map((key, n) => (
                  <button
                    key={key}
                    aria-pressed={layers[key]}
                    onClick={() => setLayers((s) => ({ ...s, [key]: !s[key] }))}
                  >
                    {["路线", "周边", "风险"][n]}
                  </button>
                ))}
              </div>
              {(["safety", "weather", "traffic"] as const).map((k, n) => (
                <p key={k}>
                  {["安全", "天气", "路况"][n]} ·{" "}
                  {live?.signal_sources?.[k]?.available
                    ? live.signal_sources[k].provider || "已接入"
                    : "暂无供应商数据"}
                </p>
              ))}
              {live?.source && <p>快照来源 · {live.source}</p>}
              <b>风险维度</b>
              {dimensions.length === 5 ? (
                <RiskRadarChart
                  dimensions={dimensions}
                  accent={accent}
                  labelColor="#585452"
                  tooltipBg="#fffdfa"
                  tooltipText="#292624"
                />
              ) : (
                <p>
                  {dimensions.map((d) => d.label + " " + d.score).join(" · ") ||
                    "暂无五维风险数据"}
                </p>
              )}
              {alerts.map((a, n) => (
                <div key={n}>
                  <b>{a.title}</b>
                  <p>{a.detail}</p>
                </div>
              ))}
            </div>
          </details>
        </div>
        {!live?.signal_sources?.safety?.available && (
          <p className={styles.caveat}>
            <ShieldAlert />
            未接入实时权威情报源
          </p>
        )}
      </section>
      <section className={styles.cityWing} aria-label="全球风险观测">
        <h2 className={styles.wingTitle}>
          <Globe2 />
          全球风险观测
        </h2>
        <AtlasCities
          directory={directory}
          destination={destination}
          locationName={locationName}
          live={live}
          selected={selectedCity}
          inspect={inspect}
          onCity={inspectCity}
        />
      </section>
      <footer className={styles.footer}>
        <Navigation />
        {updated ? "更新于 " + updated : "等待数据更新"}
        <i />
        探索者安全库
      </footer>
    </div>,
    document.body,
  );
}
