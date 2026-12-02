"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Globe, { type GlobeMethods } from "react-globe.gl";
import {
  AmbientLight,
  BufferGeometry,
  CanvasTexture,
  DirectionalLight,
  Group,
  LineBasicMaterial,
  LineDashedMaterial,
  LineLoop,
  LineSegments,
  MeshPhongMaterial,
  Sprite,
  SpriteMaterial,
  Vector3,
} from "three";
import { Minus, Plus, RotateCw, Target } from "lucide-react";
import type { RoutePoint } from "./WorldSafetyGlobe";
import styles from "./WorldSafetyGlobe.module.css";

type Coordinate = [number, number];
export interface AtlasPin {
  lat: number;
  lng: number;
  name: string;
  kind: "city" | "context" | "route" | "signal";
  index?: number;
  color?: string;
}

const ringLayers = [
  { radius: 1.05, tilt: 8 },
  { radius: 1.18, tilt: 18 },
];
function makeArmillaryRing(
  radius: number,
  tilt: number,
  color: string,
  globeRadius: number,
) {
  const group = new Group();
  const outer = radius > 1.1;
  const r = radius * globeRadius;
  const point = (angle: number, distance = r) =>
    new Vector3(Math.cos(angle) * distance, 0, Math.sin(angle) * distance);
  const circle = new BufferGeometry().setFromPoints(
    Array.from({ length: 360 }, (_, n) => point((n * Math.PI) / 180)),
  );
  const ink = {
    color,
    transparent: true,
    opacity: outer ? 0.43 : 0.27,
    depthWrite: false,
  };
  const line = new LineLoop(
    circle,
    outer
      ? new LineBasicMaterial(ink)
      : new LineDashedMaterial({ ...ink, dashSize: 1.6, gapSize: 0.65 }),
  );
  line.computeLineDistances();
  group.add(line);
  if (outer) {
    const ticks = [];
    for (let degree = 0; degree < 360; degree += 2) {
      const angle = (degree * Math.PI) / 180;
      ticks.push(
        point(angle),
        point(angle, r + (degree % 10 === 0 ? 1.35 : 0.55)),
      );
      if (degree % 45 === 0) {
        const canvas = document.createElement("canvas");
        canvas.width = 96;
        canvas.height = 48;
        const ctx = canvas.getContext("2d");
        if (!ctx) continue;
        ctx.font = "26px Georgia";
        ctx.fillStyle = color;
        ctx.textAlign = "center";
        ctx.fillText(degree + "°", 48, 33);
        const mark = new Sprite(
          new SpriteMaterial({
            map: new CanvasTexture(canvas),
            transparent: true,
            opacity: 0.7,
            depthWrite: false,
          }),
        );
        mark.position.copy(point(angle, r + 3.5));
        mark.scale.set(7, 3.5, 1);
        group.add(mark);
      }
    }
    group.add(
      new LineSegments(
        new BufferGeometry().setFromPoints(ticks),
        new LineBasicMaterial(ink),
      ),
    );
  }
  group.rotation.z = (tilt * Math.PI) / 180;
  return group;
}

interface Props {
  center: Coordinate;
  origin?: Coordinate;
  route: RoutePoint[];
  pins: AtlasPin[];
  index: number;
  focus: { lat: number; lng: number; close: boolean } | null;
  routeVisible: boolean;
  global: boolean;
  accent: string;
  onGlobal: () => void;
  onRoute: (n: number) => void;
  onCity: (name: string) => void;
}

export default function AtlasGlobe({
  center: [lng, lat],
  origin,
  route,
  pins,
  index,
  focus,
  routeVisible,
  global,
  accent,
  onGlobal,
  onRoute,
  onCity,
}: Props) {
  const globe = useRef<GlobeMethods | undefined>(undefined);
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [rotate, setRotate] = useState(false);
  const [lost, setLost] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [ready, setReady] = useState(false);
  const [textureStatus, setTextureStatus] = useState<
    "loading" | "ready" | "error"
  >("loading");
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const preview = new Image();
    preview.onload = () => setTextureStatus("ready");
    preview.onerror = () => setTextureStatus("error");
    preview.src = "/globe/paper-atlas.webp";
    return () => {
      preview.onload = null;
      preview.onerror = null;
    };
  }, [generation]);
  useEffect(() => {
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => {
      setReduced(mq.matches);
      if (mq.matches) setRotate(false);
    };
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (!host.current) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    observer.observe(host.current);
    return () => observer.disconnect();
  }, []);
  // Fit the globe and its outer ring between the two journals. Globe.gl uses a 50° vertical field of view.
  const mobile = size.width < 880;
  const availableWidth = mobile
    ? size.width * 0.77
    : (size.width - 2 * Math.min(296, size.width * 0.225) - 84) / 1.2;
  const diameter = Math.max(
    1,
    Math.min(size.height * (mobile ? 0.76 : 0.84), availableWidth),
  );
  const altitude =
    Math.hypot(1, size.height / (diameter * Math.tan((25 * Math.PI) / 180))) -
    1;
  useEffect(() => {
    if (!ready) return;
    const position = focus
      ? {
          lat: focus.lat,
          lng: focus.lng,
          altitude: focus.close ? Math.max(0.48, altitude * 0.56) : altitude,
        }
      : {
          lat: global ? 21 : lat - 9,
          lng: global ? 15 : lng - 9,
          altitude: global ? altitude * 1.13 : altitude,
        };
    globe.current?.pointOfView(position, reduced ? 0 : 650);
  }, [ready, lat, lng, altitude, global, focus, reduced]);
  useEffect(() => {
    if (!ready || !globe.current) return;
    globe.current.controls().autoRotate = rotate;
  }, [rotate, ready]);
  useEffect(() => {
    if (focus) setRotate(false);
  }, [focus]);
  useEffect(() => {
    if (!ready) return;
    const canvas = globe.current?.renderer().domElement;
    const handleLoss = (e: Event) => {
      e.preventDefault();
      setLost(true);
    };
    const handleRestore = () => setLost(false);
    canvas?.addEventListener("webglcontextlost", handleLoss);
    canvas?.addEventListener("webglcontextrestored", handleRestore);
    return () => {
      canvas?.removeEventListener("webglcontextlost", handleLoss);
      canvas?.removeEventListener("webglcontextrestored", handleRestore);
    };
  }, [ready]);
  // A remounted WebGL scene needs a fresh material because Globe disposes its textures.
  const material = useMemo(
    () =>
      new MeshPhongMaterial({
        specular: "#181510",
        shininess: 7,
        bumpScale: 0.07,
      }),
    [generation],
  );
  const drawRing = useCallback(
    (item: object) => {
      const { radius, tilt } = item as (typeof ringLayers)[number];
      return makeArmillaryRing(
        radius,
        tilt,
        accent,
        globe.current?.getGlobeRadius() ?? 100,
      );
    },
    [accent],
  );
  const arcs = useMemo(() => {
    if (!routeVisible) return [];
    const stops = route.map((p) => p.lnglat);
    if (origin) stops.unshift(origin);
    return stops.slice(1).flatMap(([endLng, endLat], n) => {
      const [startLng, startLat] = stops[n];
      return startLat === endLat && startLng === endLng
        ? []
        : [{ startLat, startLng, endLat, endLng }];
    });
  }, [route, origin, routeVisible]);
  const drawPin = useCallback(
    (item: object) => {
      const pin = item as AtlasPin;
      const interactive = pin.kind === "route" || pin.kind === "city";
      const dot = document.createElement(interactive ? "button" : "div");
      if (dot instanceof HTMLButtonElement) {
        dot.type = "button";
        dot.setAttribute("aria-label", "定位" + pin.name);
      }
      dot.className = styles.pin;
      dot.dataset.kind = pin.kind;
      dot.dataset.selected = String(
        pin.kind === "route" && pin.index === index,
      );
      if (pin.color) dot.style.setProperty("--pin", pin.color);
      const label = document.createElement("span");
      label.textContent = pin.name;
      dot.appendChild(label);
      dot.onclick = (event) => {
        event.stopPropagation();
        if (pin.kind === "route" && pin.index !== undefined) {
          setRotate(false);
          onRoute(pin.index);
        }
        if (pin.kind === "city") {
          setRotate(false);
          onCity(pin.name);
        }
      };
      return dot;
    },
    [index, onRoute, onCity],
  );
  const zoom = (factor: number) => {
    const api = globe.current;
    if (api)
      api.pointOfView(
        {
          altitude: Math.max(
            0.25,
            Math.min(12, api.pointOfView().altitude * factor),
          ),
        },
        reduced ? 0 : 260,
      );
  };
  return (
    <>
      <div className={styles.stage} ref={host} aria-label="交互式 3D 地球">
        {size.width > 0 && textureStatus === "ready" && (
          <Globe
            key={generation}
            ref={globe}
            width={size.width}
            height={size.height}
            backgroundColor="rgba(0,0,0,0)"
            globeImageUrl="/globe/paper-atlas.webp"
            bumpImageUrl="/globe/relief.webp"
            globeMaterial={material}
            globeCurvatureResolution={2}
            atmosphereColor={accent}
            atmosphereAltitude={0.065}
            customLayerData={ringLayers}
            customThreeObject={drawRing}
            arcsData={arcs}
            arcColor={() => [accent, accent + "ad"]}
            arcStroke={0.13}
            arcAltitudeAutoScale={0.18}
            arcDashLength={0.97}
            arcDashGap={0.03}
            arcDashAnimateTime={reduced ? 0 : 4400}
            arcsTransitionDuration={0}
            htmlElementsData={pins}
            htmlLat="lat"
            htmlLng="lng"
            htmlAltitude={0.004}
            htmlElement={drawPin}
            htmlTransitionDuration={0}
            onGlobeReady={() => {
              const api = globe.current;
              if (!api) return;
              const sun = new DirectionalLight(0xfff6ec, 1.15);
              sun.position
                .copy(api.camera().position)
                .add(new Vector3(-160, 230, 140));
              api.lights([new AmbientLight(0xffffff, 2.4), sun]);
              const controls = api.controls();
              controls.enableDamping = true;
              controls.enablePan = true;
              controls.dampingFactor = 0.09;
              controls.autoRotateSpeed = 0.45;
              api.pointOfView({ lat: lat - 9, lng: lng - 9, altitude }, 0);
              setReady(true);
            }}
          />
        )}
      </div>
      <div className={styles.tools} aria-label="观测视角">
        <button
          type="button"
          title="全球视野"
          aria-label={global ? "退出全球视野" : "打开全球视野"}
          aria-pressed={global}
          onClick={() => {
            setRotate(false);
            onGlobal();
          }}
        >
          <Target />
        </button>
        <button
          type="button"
          title="自动巡航"
          aria-label={rotate ? "停止自动巡航" : "开启自动巡航"}
          aria-pressed={rotate}
          onClick={() => setRotate((v) => !v)}
        >
          <RotateCw />
        </button>
        <i />
        <button
          type="button"
          title="放大"
          aria-label="放大地球"
          onClick={() => zoom(0.78)}
        >
          <Plus />
        </button>
        <button
          type="button"
          title="缩小"
          aria-label="缩小地球"
          onClick={() => zoom(1.28)}
        >
          <Minus />
        </button>
      </div>
      {(lost || textureStatus !== "ready") && (
        <div className={styles.renderStatus} role="status">
          {lost
            ? "3D 渲染已中断"
            : textureStatus === "error"
              ? "地球纹理加载失败"
              : "正在展开地球仪…"}
          {(lost || textureStatus === "error") && (
            <button
              type="button"
              onClick={() => {
                setLost(false);
                setReady(false);
                setTextureStatus("loading");
                setGeneration((value) => value + 1);
              }}
            >
              重试
            </button>
          )}
        </div>
      )}
    </>
  );
}
