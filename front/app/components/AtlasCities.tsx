"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowDownUp, ChevronDown } from "lucide-react";
import {
  continent,
  levelText,
  riskLevelOf,
  type AtlasCity,
} from "../lib/globeCities";
import {
  fetchGlobalRiskSnapshots,
  summarizeGlobalRiskSnapshot,
} from "../lib/riskSnapshot";
import type { SafetyInfo } from "./WorldSafetyGlobe";
import styles from "./WorldSafetyGlobe.module.css";

interface Props {
  directory: AtlasCity[];
  destination: AtlasCity;
  locationName: string;
  live?: SafetyInfo;
  selected: string;
  inspect: { name: string } | null;
  onCity: (name: string) => void;
}

export default function AtlasCities({
  directory,
  destination,
  locationName,
  live,
  selected,
  inspect,
  onCity,
}: Props) {
  const [region, setRegion] = useState(continent(destination));
  const [open, setOpen] = useState(true);
  const [all, setAll] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [checked, setChecked] = useState<string[]>([]);
  const [snapshots, setSnapshots] = useState<Record<string, SafetyInfo>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [comparison, setComparison] = useState(false);
  const [requestedCities, setRequestedCities] = useState<AtlasCity[]>([]);
  const grouped = useMemo(
    () =>
      directory.filter(
        (c) => continent(c) === region && c.name !== destination.name,
      ),
    [directory, destination, region],
  );
  const visible = all || comparing ? grouped : grouped.slice(0, 3);
  const rows =
    continent(destination) === region ? [...visible, destination] : visible;
  const regions = new Set(directory.map((c) => c.regionGroup));
  useEffect(() => {
    if (!inspect) return;
    const city = directory.find((c) => c.name === inspect.name);
    if (!city) return;
    setOpen(true);
    setRegion(continent(city));
    const regional = directory.filter(
      (c) => continent(c) === continent(city) && c.name !== destination.name,
    );
    if (regional.findIndex((c) => c.name === city.name) >= 3) setAll(true);
    setRequestedCities(city.name === destination.name ? [] : [city]);
  }, [inspect, directory, destination.name]);

  useEffect(() => {
    setError("");
    setLoading(requestedCities.length > 0);
    if (!requestedCities.length) return;
    let current = true;
    void fetchGlobalRiskSnapshots(
      requestedCities.map((city) => ({
        city: city.name,
        coordinate: [city.lng, city.lat],
      })),
    )
      .then((response) => {
        if (!current) return;
        const next: Record<string, SafetyInfo> = {};
        response.results.forEach((item) => {
          if (item.snapshot) next[item.city] = item.snapshot;
        });
        setSnapshots((previous) => ({ ...previous, ...next }));
        if (
          response.errors.length ||
          Object.keys(next).length < requestedCities.length
        ) {
          setError(response.errors[0]?.message || "部分城市暂无可用快照");
        }
      })
      .catch(() => {
        if (current) setError("城市快照暂不可用，可点击城市重新查询。");
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [requestedCities]);
  const switchRegion = (next: string) => {
    setRegion(next);
    setAll(false);
    setError("");
  };
  return (
    <div className={styles.paper}>
      <button
        className={styles.cityHeading}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        全球城市参考
        <ChevronDown />
      </button>
      {open && (
        <>
          <div className={styles.tabs} aria-label="城市区域">
            {["亚太", "欧洲", "美洲", "其他"].map((name) => (
              <button
                key={name}
                aria-pressed={name === region}
                onClick={() => switchRegion(name)}
              >
                {name}
              </button>
            ))}
          </div>
          <div className={styles.cityRows}>
            {rows.map((city) => {
              const snapshot =
                city.name === destination.name
                  ? (live ?? snapshots[city.name])
                  : snapshots[city.name];
              const level = riskLevelOf(snapshot);
              const value = snapshot?.cii_score;
              return (
                <div
                  className={styles.cityRow}
                  key={city.name}
                  data-selected={city.name === selected}
                >
                  {comparing && (
                    <input
                      type="checkbox"
                      aria-label={"选择" + city.name + "进行对比"}
                      checked={checked.includes(city.name)}
                      disabled={
                        !checked.includes(city.name) && checked.length >= 4
                      }
                      onChange={() => {
                        setChecked((v) =>
                          v.includes(city.name)
                            ? v.filter((s) => s !== city.name)
                            : [...v, city.name],
                        );
                        setComparison(false);
                      }}
                    />
                  )}
                  <button
                    onClick={() => onCity(city.name)}
                    aria-label={"定位并查看" + city.name}
                  >
                    <b>
                      {city.name === destination.name
                        ? locationName
                        : city.name}
                    </b>
                    <span className={styles.cityScore}>
                      {typeof value === "number" && Number.isFinite(value)
                        ? value.toFixed(1)
                        : "—"}
                    </span>
                    <span className={styles.seal} data-level={level}>
                      {snapshot?.is_estimated
                        ? "估算"
                        : level
                          ? levelText[level]
                          : "待查询"}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
          <div className={styles.cityActions}>
            {grouped.length > 3 && !comparing && (
              <button onClick={() => setAll((v) => !v)}>
                {all ? "收起列表" : "更多城市"}
                <ChevronDown />
              </button>
            )}
            <button
              aria-pressed={comparing}
              onClick={() => setComparing((v) => !v)}
            >
              <ArrowDownUp />
              {comparing ? "结束对比" : "城市对比"}
            </button>
          </div>
          {comparing && (
            <div className={styles.compare}>
              <button
                disabled={loading || checked.length < 2}
                onClick={() => {
                  setRequestedCities(
                    directory.filter((city) => checked.includes(city.name)),
                  );
                  setComparison(true);
                }}
              >
                对比已选城市（{checked.length}/4）
              </button>
              {comparison &&
                checked.map((name) => {
                  const snap =
                    snapshots[name] ??
                    (name === destination.name ? live : undefined);
                  const summary = summarizeGlobalRiskSnapshot(
                    snap ? { ...snap } : null,
                  );
                  return (
                    <div key={name}>
                      <b>
                        {name} · {summary.cii}
                        {summary.estimated && "（估算）"}
                      </b>
                      <p>
                        {summary.source} · {summary.freshness}
                      </p>
                      {summary.signals.map((s) => (
                        <p key={s.key}>
                          {s.label} ·{" "}
                          {s.available
                            ? s.provider + " · " + s.freshness
                            : "无数据"}
                        </p>
                      ))}
                    </div>
                  );
                })}
            </div>
          )}
          {loading && (
            <p className={styles.feedback} role="status">
              正在查询城市快照…
            </p>
          )}
          {error && (
            <p className={styles.feedback} role="status">
              {error}
            </p>
          )}
          <div className={styles.cityFoot}>
            <p>城市点位用于定位，风险以已接入信号为准。</p>
            <span>
              {regions.size} 区域 · {directory.length} 城市
            </span>
          </div>
        </>
      )}
    </div>
  );
}
