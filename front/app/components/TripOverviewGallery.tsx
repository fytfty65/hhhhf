"use client";

import { useEffect, useState, type RefObject } from "react";
import { Camera, Star } from "lucide-react";
import type { RoutePoint } from "../InteractiveAmapComponent";
import { getCleanPhotoUrl } from "../lib/lobbyUtils";
import { parseCostNumber } from "../lib/radarTheme";
import { needsRouteVerification } from "../lib/tripOverview";
import styles from "./TripOverview.module.css";

function GalleryPhoto({ route }: { route: RoutePoint }) {
  const [photoIndex, setPhotoIndex] = useState(0);
  const photos = (route.photos || []).map(getCleanPhotoUrl).filter(Boolean);
  const photo = photos[photoIndex];
  if (!photo)
    return (
      <div className={styles.photoPlaceholder}>
        <Camera />
        <span>实景照片待补充</span>
      </div>
    );
  return (
    <img
      src={photo}
      alt={route.name}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setPhotoIndex((index) => index + 1)}
    />
  );
}

interface Props {
  routes: RoutePoint[];
  items: { route: RoutePoint; index: number }[];
  selected: number | null;
  railRef?: RefObject<HTMLDivElement | null>;
  onSelect: (index: number) => void;
}

export default function TripOverviewGallery({
  routes,
  items,
  selected,
  railRef,
  onSelect,
}: Props) {
  useEffect(() => {
    if (selected === null) return;
    const rail = railRef?.current;
    const card = rail?.querySelector<HTMLElement>(
      '[data-poi-index="' + selected + '"]',
    );
    if (rail && card) {
      const left =
        card.offsetLeft -
        rail.offsetLeft -
        rail.clientWidth / 2 +
        card.clientWidth / 2;
      rail.scrollTo({
        left,
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
    }
  }, [selected, items, railRef]);

  return (
    <div ref={railRef} className={styles.gallery} aria-label="行程节点画廊">
      {items.map(({ route, index }) => {
        const category = route.tags?.[0] || route.category || route.type || "";
        const type = /餐|食|寻味|food|restaurant/.test(category)
          ? "美食"
          : /宿|酒店|hotel/.test(category) || route.is_hotel
            ? "住宿"
            : /文化|博物|历史|museum/.test(category + route.name)
              ? "文化"
              : "风景";
        const rating = Number(route.rating);
        const knownPrice =
          parseCostNumber(route.cost) > 0 ||
          /免费|^\s*[¥￥]?\s*0(?:\.0+)?(?:元)?\s*$/.test(route.cost || "");
        const price = knownPrice
          ? route.cost!.replace(/^预估花费[：:]/, "")
          : type === "美食"
            ? "待补充餐费"
            : type === "住宿"
              ? "待补充房价"
              : "待补充票价";
        return (
          <button
            key={index + "-" + route.name}
            className={styles.poi}
            data-poi-index={index}
            aria-pressed={selected === index}
            aria-label={"在地图查看" + route.name}
            onClick={() => onSelect(index)}
          >
            <div className={styles.photo}>
              <GalleryPhoto
                key={route.name + route.photos?.join("|")}
                route={route}
              />
              <span className={styles.number}>
                {String(index + 1).padStart(2, "0")}
              </span>
              <span className={styles.category}>{type}</span>
            </div>
            <div className={styles.poiCaption}>
              <h4>{route.name}</h4>
              <p>
                {Number.isFinite(rating) && rating > 0 && (
                  <span className={styles.rating}>
                    <Star />
                    {rating}
                  </span>
                )}
                <span>{price}</span>
                {needsRouteVerification(route) && (
                  <i title="待核实节点" className={styles.verificationDot} />
                )}
              </p>
            </div>
          </button>
        );
      })}
      {!items.length && (
        <p className={styles.empty}>
          {routes.length
            ? "当前日期没有符合条件的节点。"
            : "生成行程后，在这里浏览沿途地点。"}
        </p>
      )}
    </div>
  );
}
