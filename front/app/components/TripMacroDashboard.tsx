"use client";

import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  KeyboardSensor,
  closestCenter,
  pointerWithin,
  useSensor,
  useSensors,
  type DragEndEvent,
  type KeyboardCoordinateGetter,
  type CollisionDetection,
  type Modifier,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  type SortingStrategy,
} from "@dnd-kit/sortable";
import {
  ArrowLeft,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Clock,
  Images,
  Map,
  MapPinned,
  RotateCcw,
  Scale,
  TrendingUp,
  Wallet,
} from "lucide-react";
import type { RoutePoint } from "../InteractiveAmapComponent";
import { validLngLat } from "../lib/mapTiles";
import {
  defaultOverviewLayout,
  readOverviewLayout,
  OVERVIEW_LAYOUT_KEY,
  routeDay,
  needsRouteVerification,
  type OverviewModule,
} from "../lib/tripOverview";
import { useFocusTrap } from "../lib/useFocusTrap";
import { useJourneySeason } from "./JourneySeasonProvider";
import JourneySeasonSelect from "./JourneySeasonSelect";
import TripOverviewModule from "./TripOverviewModule";
import TripOverviewGallery from "./TripOverviewGallery";
import BudgetForecastChart, {
  type ForecastDay,
} from "./charts/BudgetForecastChart";
import CostBarChart from "./charts/CostBarChart";
import TimelineGanttChart from "./charts/TimelineGanttChart";
import styles from "./TripOverview.module.css";

interface TripMacroDashboardProps {
  cityName: string;
  timelineDay: number;
  timelineDays: number[];
  routes: RoutePoint[];
  dayTotal: number;
  dailyBudget: number;
  memberCount: number;
  avgCost: number;
  overrun: number;
  hasOverrun: boolean;
  costSortedNodes: RoutePoint[];
  maxNodeCost: number;
  dailyForecast: {
    perDay: ForecastDay[];
    totalSpent: number;
    totalBudget: number;
    remaining: number;
  };
  onDayChange: (day: number) => void;
  onPoiSelect: (index: number) => void;
  onClose: () => void;
  onExit?: () => void;
  onArbitration?: () => void;
  onNotificationHost?: (host: HTMLDivElement | null) => void;
}

const moduleNames: Record<OverviewModule, string> = {
  budget: "这趟行程花多少",
  route: "路线检查",
  forecast: "每天花费走势",
  costs: "哪些节点最贵",
  gallery: "行程节点画廊",
  timeline: "每天怎么走",
};
const inks = {
  spring: "#a63f56",
  summer: "#1b6b5a",
  autumn: "#c05a2b",
  winter: "#5a4f96",
};

const collisionDetection: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length ? hits : closestCenter(args);
};
const keepPreviewOnCanvas: Modifier = ({
  transform,
  draggingNodeRect,
  windowRect,
}) => {
  if (!draggingNodeRect || !windowRect) return transform;
  return {
    ...transform,
    x: Math.max(
      8 - draggingNodeRect.left,
      Math.min(transform.x, windowRect.width - draggingNodeRect.right - 8),
    ),
  };
};

export default function TripMacroDashboard({
  cityName,
  timelineDay,
  timelineDays,
  routes,
  dayTotal,
  dailyBudget,
  memberCount,
  avgCost,
  overrun,
  hasOverrun,
  costSortedNodes,
  maxNodeCost,
  dailyForecast,
  onDayChange,
  onPoiSelect,
  onClose,
  onExit,
  onArbitration,
  onNotificationHost,
}: TripMacroDashboardProps) {
  const { season } = useJourneySeason();
  const dialog = useFocusTrap<HTMLDivElement>(true);
  const scrollArea = useRef<HTMLDivElement>(null);
  const galleryRail = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState(defaultOverviewLayout);
  const [restored, setRestored] = useState(false);
  const [dragged, setDragged] = useState<OverviewModule | null>(null);
  const [onlyUnverified, setOnlyUnverified] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [focusGallery, setFocusGallery] = useState(0);
  const [notice, setNotice] = useState("");
  // Reflow the mixed full/half-width grid instead of treating each card as an
  // equally-sized cell. This keeps both the placeholder and its neighbors apart.
  const sortingStrategy: SortingStrategy = ({
    activeIndex,
    overIndex,
    index,
    rects,
  }) => {
    if (activeIndex < 0 || overIndex < 0 || !rects[index]) return null;
    const left = Math.min(...rects.map((rect) => rect.left));
    const right = Math.max(...rects.map((rect) => rect.right));
    const width = right - left;
    const columns = rects.some((rect) => rect.width < width * 0.75) ? 2 : 1;
    const gap = columns === 2 ? 20 : 14;
    const order = arrayMove(layout.order, activeIndex, overIndex);
    let top = Math.min(...rects.map((rect) => rect.top));
    let column = 0;
    let rowHeight = 0;
    for (const id of order) {
      const originalIndex = layout.order.indexOf(id);
      const rect = rects[originalIndex];
      const full = columns === 1 || (id !== "forecast" && id !== "costs");
      if (full && column) {
        top += rowHeight + gap;
        column = 0;
        rowHeight = 0;
      }
      const x = left + column * ((width - gap) / 2 + gap);
      if (originalIndex === index)
        return { x: x - rect.left, y: top - rect.top, scaleX: 1, scaleY: 1 };
      rowHeight = Math.max(rowHeight, rect.height);
      column += full ? columns : 1;
      if (column === columns) {
        top += rowHeight + gap;
        column = 0;
        rowHeight = 0;
      }
    }
    return null;
  };
  // Center the dragged rectangle on its destination. The cards have different
  // widths and heights, so aligning their top-left corners can hit a neighbor.
  const keyboardCoordinates: KeyboardCoordinateGetter = (
    event,
    { context, currentCoordinates },
  ) => {
    const step =
      event.code === "ArrowUp" || event.code === "ArrowLeft"
        ? -1
        : event.code === "ArrowDown" || event.code === "ArrowRight"
          ? 1
          : 0;
    if (!step || !context.active || !context.collisionRect) return;
    event.preventDefault();
    const current = layout.order.indexOf(
      (context.over?.id || context.active.id) as OverviewModule,
    );
    const target = layout.order[current + step];
    const rect = target && context.droppableRects.get(target);
    if (!rect) return;
    return {
      x:
        currentCoordinates.x +
        rect.left +
        rect.width / 2 -
        context.collisionRect.left -
        context.collisionRect.width / 2,
      y:
        currentCoordinates.y +
        rect.top +
        rect.height / 2 -
        context.collisionRect.top -
        context.collisionRect.height / 2,
    };
  };
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: keyboardCoordinates,
    }),
  );

  useEffect(() => {
    try {
      setLayout(readOverviewLayout(localStorage.getItem(OVERVIEW_LAYOUT_KEY)));
    } catch {
      /* Use the default layout when storage is unavailable. */
    }
    setRestored(true);
  }, []);
  useEffect(() => {
    if (!restored) return;
    try {
      localStorage.setItem(OVERVIEW_LAYOUT_KEY, JSON.stringify(layout));
    } catch {
      /* The current layout stays usable in memory. */
    }
  }, [layout, restored]);
  useEffect(() => {
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !dragged)
        onClose();
    };
    window.addEventListener("keydown", close);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener("keydown", close);
    };
  }, [onClose, dragged]);
  useEffect(() => {
    if (!focusGallery) return;
    const gallery = scrollArea.current?.querySelector<HTMLElement>(
      '[data-module="gallery"]',
    );
    gallery?.scrollIntoView({
      block: "nearest",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
    if (selected !== null)
      galleryRail.current
        ?.querySelector<HTMLButtonElement>(
          '[data-poi-index="' + selected + '"]',
        )
        ?.focus({ preventScroll: true });
  }, [focusGallery, selected]);

  const changed =
    layout.order.join() !== defaultOverviewLayout().order.join() ||
    layout.collapsed.join() !== defaultOverviewLayout().collapsed.join();
  const collapsed = (id: OverviewModule) => layout.collapsed.includes(id);
  const toggle = (id: OverviewModule) =>
    setLayout((current) => ({
      ...current,
      collapsed: current.collapsed.includes(id)
        ? current.collapsed.filter((item) => item !== id)
        : [...current.collapsed, id],
    }));
  const moveModule = ({ active, over }: DragEndEvent) => {
    if (over && active.id !== over.id) {
      setLayout((current) => ({
        ...current,
        order: arrayMove(
          current.order,
          current.order.indexOf(active.id as OverviewModule),
          current.order.indexOf(over.id as OverviewModule),
        ),
      }));
      setNotice(moduleNames[active.id as OverviewModule] + "顺序已更新");
    }
    setDragged(null);
  };
  const showNode = (index: number) => {
    setSelected(index);
    setOnlyUnverified(false);
    onDayChange(routeDay(routes[index]));
    setLayout((current) => ({
      ...current,
      collapsed: current.collapsed.filter((id) => id !== "gallery"),
    }));
    setFocusGallery((value) => value + 1);
  };
  const filterUnverified = () => {
    setOnlyUnverified((value) => !value);
    setLayout((current) => ({
      ...current,
      collapsed: current.collapsed.filter((id) => id !== "gallery"),
    }));
    setFocusGallery((value) => value + 1);
  };
  const galleryItems = routes
    .map((route, index) => ({ route, index }))
    .filter(({ route }) =>
      onlyUnverified
        ? needsRouteVerification(route)
        : routeDay(route) === timelineDay,
    );
  const panGallery = (direction: number) => {
    const rail = galleryRail.current;
    rail?.scrollBy({
      left: direction * rail.clientWidth * 0.85,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  };
  const verifiedCount = routes.filter((route) =>
    validLngLat(route.lnglat),
  ).length;
  const estimatedCount = routes.filter(needsRouteVerification).length;
  const dayCounts = timelineDays.map(
    (day) =>
      routes.filter(
        (route) =>
          routeDay(route) === day &&
          !route.is_hotel &&
          !route.tags?.includes("住宿"),
      ).length,
  );
  const daySpread = dayCounts.length
    ? Math.max(...dayCounts) - Math.min(...dayCounts)
    : 0;
  const percent =
    dailyBudget > 0 ? Math.round((dayTotal / dailyBudget) * 100) : 0;
  const budgetStatus =
    dailyBudget <= 0
      ? "未设预算"
      : hasOverrun
        ? "超支预警"
        : percent >= 85
          ? "接近预算"
          : "预算健康";
  const budgetTone =
    dailyBudget <= 0
      ? "neutral"
      : hasOverrun
        ? "danger"
        : percent >= 85
          ? "warn"
          : "safe";
  const chartPalette = {
    accent: inks[season],
    muted: "#756e6a",
    divider: "#ede6e2",
    labelBg: "#ffffff",
    border: "#e8ddd9",
    danger: "#b43b4a",
    safe: "#64816e",
    warn: "#9a6314",
    gold: "#ad959a",
  };
  const moduleIcon: Record<OverviewModule, ReactNode> = {
    budget: <Wallet />,
    route: <MapPinned />,
    forecast: <TrendingUp />,
    costs: <BarChart3 />,
    gallery: <Images />,
    timeline: <Clock />,
  };
  const content = (preview = false): Record<OverviewModule, ReactNode> => ({
    budget: (
      <div className={styles.budgetBody}>
        <div className={styles.budgetMetrics}>
          <div>
            <span>Day {timelineDay} 已计价</span>
            <strong>{dayTotal > 0 ? "¥" + dayTotal : "—"}</strong>
          </div>
          <div>
            <span>日均预算</span>
            <strong>{dailyBudget > 0 ? "¥" + dailyBudget : "—"}</strong>
          </div>
          <div>
            <span>预算状态</span>
            <strong className={styles.budgetState} data-tone={budgetTone}>
              <i />
              {dailyBudget <= 0
                ? "未设"
                : hasOverrun
                  ? "超 ¥" + Math.round(overrun)
                  : percent >= 85
                    ? "接近上限"
                    : "健康"}
            </strong>
          </div>
          <div>
            <span>人均已计价</span>
            <strong>
              ¥{avgCost}
              <small> / {memberCount}人</small>
            </strong>
          </div>
        </div>
        {dailyBudget > 0 && (
          <div className={styles.budgetProgress}>
            <p>
              <span>预算使用率</span>
              <b>{percent}%</b>
            </p>
            <div
              className={styles.track}
              role="meter"
              aria-label="预算使用率"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.min(100, percent)}
              aria-valuetext={percent + "%"}
            >
              <span
                style={{
                  width: Math.min(100, percent) + "%",
                  background: hasOverrun
                    ? "#b43b4a"
                    : percent >= 85
                      ? "#c68626"
                      : "var(--accent-primary)",
                }}
              />
              <i style={{ left: "50%" }} />
              <i style={{ left: "80%" }} />
            </div>
          </div>
        )}
      </div>
    ),
    route: (
      <>
        <div className={styles.routeMetrics}>
          <div>
            <span>节点总数</span>
            <strong>{routes.length}</strong>
          </div>
          <div>
            <span>地图定位</span>
            <strong className={styles.safe}>
              {routes.length
                ? Math.round((verifiedCount / routes.length) * 100)
                : 0}
              %
            </strong>
          </div>
          <button
            onClick={filterUnverified}
            aria-pressed={onlyUnverified}
            aria-label="筛选待核实节点"
          >
            <span>待核实节点</span>
            <strong>
              {estimatedCount > 0 && <i className={styles.verificationDot} />}
              {estimatedCount}
            </strong>
          </button>
          <div>
            <span>每日白天节点</span>
            <div className={styles.dayChips}>
              {dayCounts.map((count, index) => (
                <button
                  key={timelineDays[index]}
                  onClick={() => onDayChange(timelineDays[index])}
                  aria-pressed={timelineDay === timelineDays[index]}
                >
                  D{timelineDays[index]} · {count}
                </button>
              ))}
            </div>
          </div>
          <div>
            <span>每天安排</span>
            <strong>
              <span
                className={styles.badge}
                data-tone={daySpread > 1 ? "warn" : "safe"}
              >
                {dayCounts.length
                  ? daySpread > 1
                    ? "差 " + daySpread + " 个"
                    : "均衡"
                  : "—"}
              </span>
            </strong>
          </div>
        </div>
        {daySpread > 1 && (
          <p className={styles.note}>
            不同日期的活动数量差异较大，可以查看节点较少的日期并补充安排。
          </p>
        )}
      </>
    ),
    forecast: (
      <>
        <div className={styles.chartCaption}>
          <span>已计价金额与预算上限</span>
          <b>
            ¥{Math.round(dailyForecast.totalSpent)} /{" "}
            {dailyForecast.totalBudget
              ? "¥" + Math.round(dailyForecast.totalBudget)
              : "—"}
          </b>
        </div>
        <div className={styles.chart}>
          <BudgetForecastChart
            mode="light"
            palette={chartPalette}
            perDay={dailyForecast.perDay}
            dailyBudget={dailyBudget}
          />
        </div>
      </>
    ),
    costs: (
      <>
        <div className={styles.chartCaption}>
          <span>
            {costSortedNodes.length
              ? costSortedNodes.length + " 个已计价节点 · 点击查看地点"
              : "暂无可核实价格"}
          </span>
        </div>
        <div className={styles.costList}>
          <CostBarChart
            mode="light"
            nodes={costSortedNodes.map((node) => ({
              name: node.name,
              cost: node.cost || "",
              index: routes.indexOf(node),
            }))}
            maxNodeCost={maxNodeCost}
            onSelectNode={(_, index) => {
              if (index !== undefined && index >= 0) showNode(index);
            }}
          />
        </div>
      </>
    ),
    gallery: (
      <>
        <div className={styles.galleryFilter}>
          <div className={styles.dayChips}>
            {timelineDays.map((day) => (
              <button
                key={day}
                aria-pressed={!onlyUnverified && timelineDay === day}
                onClick={() => {
                  setOnlyUnverified(false);
                  onDayChange(day);
                }}
              >
                Day {day}
              </button>
            ))}
          </div>
          {onlyUnverified && (
            <button
              className={styles.filterTag}
              onClick={() => setOnlyUnverified(false)}
            >
              待核实 · {galleryItems.length} 个 <span>×</span>
            </button>
          )}
        </div>
        <TripOverviewGallery
          routes={routes}
          items={galleryItems}
          selected={selected}
          railRef={preview ? undefined : galleryRail}
          onSelect={onPoiSelect}
        />
      </>
    ),
    timeline: (
      <>
        <div className={styles.chartCaption}>
          <span>按天查看路线顺序 · 点击节点查看地图</span>
        </div>
        <div className={styles.timeline}>
          <TimelineGanttChart
            mode="light"
            palette={chartPalette}
            timelineDays={timelineDays}
            routes={routes}
            onSelectNode={onPoiSelect}
          />
        </div>
        <div className={styles.daySlider}>
          <label htmlFor={preview ? "overview-day-preview" : "overview-day"}>
            行程时间轴 · Day {timelineDay}
          </label>
          <input
            id={preview ? "overview-day-preview" : "overview-day"}
            type="range"
            min={0}
            max={Math.max(0, timelineDays.length - 1)}
            value={Math.max(0, timelineDays.indexOf(timelineDay))}
            onChange={(event) =>
              onDayChange(timelineDays[Number(event.target.value)])
            }
            aria-label="行程时间轴 Day 选择"
            disabled={!timelineDays.length}
          />
        </div>
      </>
    ),
  });
  const moduleContent = content();
  return createPortal(
    <div
      ref={dialog}
      className={styles.overview}
      role="dialog"
      aria-modal="true"
      aria-label="行程总览"
      data-season={season}
      style={{ "--accent-primary": inks[season] } as CSSProperties}
    >
      <div ref={scrollArea} className={styles.scrollArea}>
        <div className={styles.sheet}>
          <header className={styles.header}>
            <div className={styles.heading}>
              <span className={styles.headingIcon}>
                <BarChart3 />
              </span>
              <div>
                <h2>
                  行程总览 <span>{cityName}</span>
                </h2>
                <p>
                  {routes.length} 个行程节点 · Day {timelineDay} 已计价{" "}
                  {dayTotal > 0 ? "¥" + dayTotal : "—"}{" "}
                  <span className={styles.badge} data-tone={budgetTone}>
                    {budgetStatus}
                  </span>
                </p>
              </div>
            </div>
            <div className={styles.headerActions}>
              {changed && (
                <button
                  className={styles.reset}
                  onClick={() => {
                    setLayout(defaultOverviewLayout());
                    setNotice("已恢复默认布局");
                  }}
                >
                  <RotateCcw />
                  重置布局
                </button>
              )}
              <div ref={onNotificationHost} className={styles.notifications} />
              <JourneySeasonSelect />
              {onArbitration && (
                <button
                  className={styles.minorAction}
                  onClick={onArbitration}
                  title="方案取舍"
                  aria-label="方案取舍"
                >
                  <Scale />
                </button>
              )}
              <button
                className={styles.backMap}
                aria-label="返回 2D 导航"
                onClick={onClose}
              >
                <Map />
                返回地图
              </button>
              {onExit && (
                <button className={styles.backLobby} onClick={onExit}>
                  <ArrowLeft />
                  返回大厅
                </button>
              )}
            </div>
          </header>
          <DndContext
            sensors={sensors}
            collisionDetection={collisionDetection}
            onDragStart={({ active }) =>
              setDragged(active.id as OverviewModule)
            }
            onDragEnd={moveModule}
            onDragCancel={() => setDragged(null)}
            accessibility={{
              screenReaderInstructions: {
                draggable:
                  "按空格抓起模块，使用方向键移动，空格放下，Escape 取消。",
              },
              announcements: {
                onDragStart: ({ active }) =>
                  "已抓起" + moduleNames[active.id as OverviewModule],
                onDragOver: ({ over }) =>
                  over
                    ? "移至" + moduleNames[over.id as OverviewModule]
                    : "移动中",
                onDragEnd: () => "模块排序已完成",
                onDragCancel: () => "已取消排序",
              },
            }}
          >
            <SortableContext items={layout.order} strategy={sortingStrategy}>
              <div className={styles.modules}>
                {layout.order.map((id) => (
                  <TripOverviewModule
                    key={id}
                    id={id}
                    title={moduleNames[id]}
                    icon={moduleIcon[id]}
                    collapsed={collapsed(id)}
                    onToggle={() => toggle(id)}
                    actions={
                      id === "gallery" ? (
                        <>
                          <span className={styles.count}>
                            {galleryItems.length} POIs
                          </span>
                          <button
                            onClick={() => panGallery(-1)}
                            aria-label="上一组地点"
                            disabled={collapsed(id)}
                          >
                            <ChevronLeft />
                          </button>
                          <button
                            onClick={() => panGallery(1)}
                            aria-label="下一组地点"
                            disabled={collapsed(id)}
                          >
                            <ChevronRight />
                          </button>
                        </>
                      ) : undefined
                    }
                  >
                    {moduleContent[id]}
                  </TripOverviewModule>
                ))}
              </div>
            </SortableContext>
            <DragOverlay
              modifiers={[keepPreviewOnCanvas]}
              dropAnimation={{
                duration: 220,
                easing: "cubic-bezier(.22,1,.36,1)",
              }}
            >
              {dragged && (
                <div className={styles.dragPreview} aria-hidden="true" inert>
                  <div className={styles.moduleHeader}>
                    <h3>
                      {moduleIcon[dragged]}
                      {moduleNames[dragged]}
                    </h3>
                  </div>
                  {!collapsed(dragged) && content(true)[dragged]}
                </div>
              )}
            </DragOverlay>
          </DndContext>
          <p className={styles.srOnly} role="status">
            {notice}
          </p>
        </div>
      </div>
    </div>,
    document.body,
  );
}
