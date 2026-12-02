export const OVERVIEW_LAYOUT_KEY = "omni_trip_overview_layout_v1";
export const OVERVIEW_MODULES = [
  "budget",
  "route",
  "forecast",
  "costs",
  "gallery",
  "timeline",
] as const;
export type OverviewModule = (typeof OVERVIEW_MODULES)[number];
export interface OverviewLayout {
  order: OverviewModule[];
  collapsed: OverviewModule[];
}

export function defaultOverviewLayout(): OverviewLayout {
  return { order: [...OVERVIEW_MODULES], collapsed: ["timeline"] };
}

export function readOverviewLayout(raw: string | null): OverviewLayout {
  try {
    const saved = JSON.parse(raw || "null");
    if (
      !saved ||
      !Array.isArray(saved.order) ||
      !Array.isArray(saved.collapsed)
    )
      return defaultOverviewLayout();
    const valid = (id: unknown): id is OverviewModule =>
      OVERVIEW_MODULES.includes(id as OverviewModule);
    const order = [...new Set<OverviewModule>(saved.order.filter(valid))];
    return {
      order: [
        ...order,
        ...OVERVIEW_MODULES.filter((id) => !order.includes(id)),
      ],
      collapsed: [...new Set<OverviewModule>(saved.collapsed.filter(valid))],
    };
  } catch {
    return defaultOverviewLayout();
  }
}

export function routeDay(point: {
  day?: number;
  time?: string;
  desc?: string;
}): number {
  const structured = Number(point.day);
  if (Number.isFinite(structured) && structured > 0) return structured;
  const match = `${point.time || ""} ${point.desc || ""}`.match(/Day\s*(\d+)/i);
  return match ? Number(match[1]) : 1;
}

export function needsRouteVerification(point: {
  estimated?: boolean;
  data_sources?: Record<string, unknown>;
}): boolean {
  return Boolean(
    point.estimated || point.data_sources?.cost_estimate === "unavailable",
  );
}
