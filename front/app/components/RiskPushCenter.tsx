'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Bell,
  BellRing,
  ShieldAlert,
  Siren,
  CloudRain,
  Navigation,
  AlertTriangle,
  X,
  CheckCircle2,
  Clock,
  Rss,
  BellOff,
  ExternalLink,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { apiJson, ApiRequestError } from '../lib/apiClient';
import { fetchRiskSnapshot } from '../lib/riskSnapshot';
import { normalizeRiskNotification, parseRiskTimestamp } from '../lib/riskNotifications';
import {
  applySnooze,
  confidenceLabel,
  isSnoozed,
  nextActionText,
  parseSnoozeMap,
  pruneSnoozes,
  scopeText,
  severityLabel,
} from '../lib/riskNotificationGuidance';
import { enqueueRiskNotificationAction, loadRiskInboxCache, removeRiskNotificationActions, saveRiskInboxCache } from '../lib/riskNotificationCache';
import { disableWebPushSubscription, requestWebPushSubscription, webPushCapability, type WebPushState } from '../lib/webPush';

const POLL_INTERVAL_MS = 30000;

// 风险接口本身就要串行拉多个上游，偶尔慢一拍是正常的。
// 不要把技术化的「请确认服务已启动」直接甩给用户。
function riskSyncErrorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.code === 'REQUEST_TIMEOUT') return '本次风险数据同步超时，系统会自动重试';
    if (error.code === 'NETWORK_UNAVAILABLE') return '网络暂时不可用，正在显示上次的风险结果';
  }
  return error instanceof Error ? error.message : '风险数据同步失败，请稍后重试';
}

export interface RiskChange {
  type: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  title: string;
  detail: string;
  replan?: { proposal_id?: string; status?: string; trip_id?: string; reason?: string; trigger_types?: string[]; expires_at?: string; changed_signals?: unknown[]; affected_nodes?: string[] };
}

interface RiskInboxItem extends RiskChange {
  id: string;
  ts: number;
  createdAt: number;
  city?: string;
  source?: string;
  estimated: boolean;
  status: 'unread' | 'read' | 'acknowledged';
  observedAt: number;
  signalSources?: Record<string, { provider?: string; estimated?: boolean; retrieved_at?: string | number | null }>;
  replan?: RiskChange['replan'];
}

interface RiskNotificationResponse {
  data?: {
    notifications?: Array<Record<string, unknown>>;
    unread_count?: number;
  };
  notifications?: Array<Record<string, unknown>>;
  unread_count?: number;
}

/** 交给需求页的提醒摘要：只带已收到的字段，没收到的不补。 */
export interface RiskInboxHandle {
  id: string;
  title: string;
  detail: string;
  city?: string;
  severity: RiskChange['severity'];
  affectedNodes?: string[];
}

interface RiskPushCenterProps {
  portalHost?: HTMLElement | null;
  plannerLayout?: boolean;
  city?: string;
  coordinate?: [number, number] | null;
  safetyInfo?: any;
  weatherInfo?: any;
  trafficInfo?: any;
  enabled?: boolean;
  // 目的地风险订阅（P5）：需用户 ID 与房间号以持久化基线并广播变更通知
  userId?: string;
  roomCode?: string;
  // 当前行程的节点名：用来算“其余几个安排本次不受影响”，拿不到就不说
  routeNodes?: string[];
  onReplan?: (proposal: RiskChange['replan']) => void;
  // 跳到旅中执行层查看受影响的具体安排（只在决策阶段可用）
  onOpenExecution?: () => void;
  // 把一条没有重排提案的提醒带回需求页，由用户确认后再生成；不会自动改方案
  onRequestReplan?: (item: RiskInboxHandle) => void;
}

// 严重等级视觉元数据
const SEVERITY_META: Record<string, { badge: string; dot: string }> = {
  HIGH: { badge: 'bg-rose-500/12 text-rose-500 border-rose-400/30', dot: 'bg-rose-500' },
  MEDIUM: { badge: 'bg-amber-500/12 text-amber-500 border-amber-400/30', dot: 'bg-amber-500' },
  LOW: { badge: 'bg-emerald-500/12 text-emerald-600 border-emerald-400/30', dot: 'bg-emerald-500' },
};

// 变更类型 → 图标
function typeIcon(type: string) {
  switch (type) {
    case 'WEATHER_CHANGE':
      return CloudRain;
    case 'TRAFFIC_CHANGE':
      return Navigation;
    case 'NEW_ALERT':
      return Siren;
    case 'RISK_LEVEL_CHANGE':
      return ShieldAlert;
    case 'CII_CHANGE':
      return AlertTriangle;
    default:
      return AlertTriangle;
  }
}

function relativeTime(ts: number) {
  const diff = Date.now() - ts;
  const s = Math.round(diff / 1000);
  if (s < 5) return '刚刚';
  if (s < 60) return `${s} 秒前`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} 分钟前`;
  const h = Math.round(m / 60);
  return `${h} 小时前`;
}

export default function RiskPushCenter({
  portalHost,
  plannerLayout = false,
  city,
  coordinate,
  safetyInfo,
  weatherInfo,
  trafficInfo,
  enabled = true,
  userId,
  roomCode,
  routeNodes,
  onReplan,
  onOpenExecution,
  onRequestReplan,
}: RiskPushCenterProps) {
  const [items, setItems] = useState<RiskInboxItem[]>([]);
  const [open, setOpen] = useState(false);
  const [serverUnread, setServerUnread] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // 暂不处理：只在本机、只在当天生效，不改行程也不改服务端处理状态
  const [snoozeMap, setSnoozeMap] = useState<Record<string, number>>({});
  const snoozeKey = `omni_risk_snooze_${userId || 'anonymous'}`;
  useEffect(() => {
    try {
      setSnoozeMap(pruneSnoozes(parseSnoozeMap(localStorage.getItem(snoozeKey))));
    } catch {}
  }, [snoozeKey]);
  const toggleSnooze = (id: string, snoozed: boolean) => {
    setSnoozeMap((previous) => {
      const next = pruneSnoozes(applySnooze(previous, id, snoozed));
      try { localStorage.setItem(snoozeKey, JSON.stringify(next)); } catch {}
      return next;
    });
  };
  const [polling, setPolling] = useState(false);
  const [lastSync, setLastSync] = useState<number | null>(null);
  const [subscribed, setSubscribed] = useState(false);
  const [subscriptionBusy, setSubscriptionBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [online, setOnline] = useState(true);
  const [cacheLoaded, setCacheLoaded] = useState(false);
  const [pushState, setPushState] = useState<WebPushState>('unsupported');
  const [pushBusy, setPushBusy] = useState(false);
  const snoozedIds = useMemo(
    () => new Set(items.filter((item) => isSnoozed(snoozeMap, item.id)).map((item) => item.id)),
    [items, snoozeMap],
  );
  const routeNodeNames = useMemo(
    () => (Array.isArray(routeNodes) ? routeNodes : []).map((name) => String(name || '').trim()).filter(Boolean),
    [routeNodes],
  );
  // 暂缓的提醒不算未读，避免“暂不处理”之后角标还在催
  const unread = useMemo(
    () => Math.max(
      0,
      Math.max(
        serverUnread - snoozedIds.size,
        items.filter((item) => item.status === 'unread' && !snoozedIds.has(item.id)).length,
      ),
    ),
    [items, serverUnread, snoozedIds],
  );

  useEffect(() => {
    if (!userId || typeof window === 'undefined') return;
    setPushState(webPushCapability());
    const updateOnline = () => setOnline(window.navigator.onLine);
    updateOnline();
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    return () => {
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
    };
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    apiJson<{ data?: { subscribed?: boolean }; subscribed?: boolean }>(`/api/v1/notifications/push/status`)
      .then((response) => {
        if (cancelled) return;
        const payload = response.data || response;
        if (payload.subscribed) setPushState('subscribed');
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [userId]);

  const togglePush = useCallback(async () => {
    if (!userId || pushBusy) return;
    setPushBusy(true);
    try {
      if (pushState === 'subscribed') {
        await disableWebPushSubscription();
        setPushState(webPushCapability() === 'disabled' ? 'disabled' : 'available');
        setStatusMessage('浏览器通知已关闭，风险提醒仍保留在站内');
      } else {
        const result = await requestWebPushSubscription();
        setPushState(result.state);
        setStatusMessage(result.message || '通知设置已更新');
      }
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : '浏览器通知设置失败，仍可使用站内通知');
    } finally {
      setPushBusy(false);
    }
  }, [pushBusy, pushState, userId]);

  useEffect(() => {
    if (!userId || cacheLoaded) return;
    const cached = loadRiskInboxCache(userId);
    if (cached) {
      setServerUnread(cached.serverUnread);
      setItems(cached.items.map((item) => ({ ...item, ts: item.ts || item.createdAt, createdAt: item.createdAt || item.ts, estimated: item.estimated === true, status: item.status || 'unread', observedAt: item.observedAt || item.createdAt })));
      if (cached.savedAt && Date.now() - cached.savedAt > 24 * 60 * 60 * 1000) {
        setStatusMessage('当前显示的是超过 24 小时的离线风险缓存，联网后会自动核验');
      }
    }
    setCacheLoaded(true);
  }, [userId, cacheLoaded]);

  // 出发前基线快照：由行程生成时推送的 safety/weather/traffic 合并而来
  const baseline = useMemo(() => {
    if (!safetyInfo && !weatherInfo && !trafficInfo) return undefined;
    return {
      cii_score: safetyInfo?.cii_score,
      risk_level: safetyInfo?.risk_level,
      crime_score: safetyInfo?.crime_score,
      weather_score: safetyInfo?.weather_score,
      political_score: safetyInfo?.political_score,
      health_score: safetyInfo?.health_score,
      traffic_score: safetyInfo?.traffic_score,
      active_alerts: safetyInfo?.active_alerts || [],
      weather: weatherInfo,
      traffic: trafficInfo,
    };
  }, [safetyInfo, weatherInfo, trafficInfo]);

  const baselineRef = useRef(baseline);
  useEffect(() => {
    baselineRef.current = baseline;
  }, [baseline]);

  const appendChanges = useCallback((changes: RiskChange[]) => {
    if (changes.length === 0) return;
    const now = Date.now();
    const stamped: RiskInboxItem[] = changes.map((c, i) => ({ ...c, id: `local:${now}-${i}`, ts: now, createdAt: now, city, status: 'unread', estimated: true, observedAt: now }));
    setItems((prev) => [...stamped, ...prev].slice(0, 100));
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && stamped[0]) {
      new Notification(`${city || '目的地'}风险提醒`, { body: `${stamped[0].title}：${stamped[0].detail}` });
    }
  }, [city]);

  const loadInbox = useCallback(async () => {
    if (!userId || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
    const cached = loadRiskInboxCache(userId);
    if (cached?.pending.length) {
      const applied: string[] = [];
      for (const action of cached.pending) {
        try {
          await apiJson(`/api/v1/risk/notifications/${encodeURIComponent(action.id)}/read?status=${action.status}`, { method: 'POST' });
          applied.push(action.id);
        } catch {
          // Keep failed actions queued for the next online event.
        }
      }
      if (applied.length) removeRiskNotificationActions(userId, applied);
    }
    const response = await apiJson<RiskNotificationResponse>(`/api/v1/risk/notifications`);
    const payload = response.data || response;
    const persisted = (Array.isArray(payload.notifications) ? payload.notifications : [])
      .map(normalizeRiskNotification)
      .filter((item): item is NonNullable<ReturnType<typeof normalizeRiskNotification>> => item !== null)
      .map((item): RiskInboxItem => ({ ...item, ts: item.createdAt, createdAt: item.createdAt }));
    setServerUnread(Number(payload.unread_count || 0));
    setItems((previous) => {
      const local = previous.filter((item) => item.id.startsWith('local:'));
      const persistedIds = new Set(persisted.map((item) => item.id));
      const persistedContent = new Set(persisted.map((item) => `${item.city || ''}|${item.title}|${item.detail}`));
      const next = [...persisted, ...local.filter((item) => !persistedIds.has(item.id))]
        .filter((item) => !item.id.startsWith('local:') || !persistedContent.has(`${item.city || ''}|${item.title}|${item.detail}`))
        .sort((a, b) => b.ts - a.ts)
        .slice(0, 100);
      return next;
    });
    const latest = loadRiskInboxCache(userId);
    saveRiskInboxCache(userId, { serverUnread: Number(payload.unread_count || 0), items: persisted.map((item) => ({ ...item, ts: item.createdAt })), pending: latest?.pending || [] });
  }, [userId]);

  const markPersistedNotificationsRead = useCallback(async () => {
    const unreadItems = items.filter((item) => !item.id.startsWith('local:') && item.status === 'unread');
    if (unreadItems.length === 0) return;
    setItems((previous) => previous.map((item) => item.status === 'unread' ? { ...item, status: 'read' } : item));
    setServerUnread((count) => Math.max(0, count - unreadItems.length));
    await Promise.all(unreadItems.map(async (item) => {
      try {
        if (!online) throw new Error('offline');
        await apiJson(`/api/v1/risk/notifications/${encodeURIComponent(item.id)}/read?status=read`, { method: 'POST' });
      } catch {
        enqueueRiskNotificationAction(userId || '', { id: item.id, status: 'read', queuedAt: Date.now() });
      }
    }));
  }, [items, online, userId]);

  const acknowledgeNotification = useCallback(async (item: RiskInboxItem) => {
    if (item.id.startsWith('local:')) {
      setItems((previous) => previous.map((entry) => entry.id === item.id ? { ...entry, status: 'acknowledged' } : entry));
      return;
    }
    try {
      if (!online) throw new Error('offline');
      await apiJson(`/api/v1/risk/notifications/${encodeURIComponent(item.id)}/read?status=acknowledged`, { method: 'POST' });
      setItems((previous) => previous.map((entry) => entry.id === item.id ? { ...entry, status: 'acknowledged' } : entry));
    } catch (error) {
      enqueueRiskNotificationAction(userId || '', { id: item.id, status: 'acknowledged', queuedAt: Date.now() });
      setItems((previous) => previous.map((entry) => entry.id === item.id ? { ...entry, status: 'acknowledged' } : entry));
      setStatusMessage('当前离线，已记录“已处理”，网络恢复后自动同步');
    }
  }, [online, userId]);

  // 「按这条提醒重排」不是替用户做决定：只是把风险原文带回需求页，
  // 由用户自己确认后再生效。没有收到受影响节点时不补任何节点名。
  const requestReplanFromItem = useCallback((it: RiskInboxItem) => {
    if (!onRequestReplan) return;
    setOpen(false);
    onRequestReplan({
      id: it.id,
      title: it.title,
      detail: it.detail,
      city: it.city || city,
      severity: it.severity,
      affectedNodes: Array.isArray(it.replan?.affected_nodes) ? it.replan!.affected_nodes : undefined,
    });
  }, [city, onRequestReplan]);

  const openExecution = useCallback(() => {
    setOpen(false);
    onOpenExecution?.();
  }, [onOpenExecution]);

  const poll = useCallback(async () => {
    if (!city) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setStatusMessage('当前网络不可用，正在显示离线风险缓存');
      setLastSync(Date.now());
      return;
    }
    setPolling(true);
    try {
      let changes: RiskChange[] = [];
      if (subscribed && userId) {
        // 已订阅：走网关订阅服务，对比服务端持久化基线，检测变更并广播房间通知
        const data = await apiJson<{ alerts?: Array<{ change?: RiskChange }> }>(`/api/v1/risk/subscriptions/check`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user_id: userId, room_id: roomCode || '' }),
        });
        const alerts = Array.isArray(data?.alerts) ? data.alerts : [];
        changes = alerts
          .map((a: any) => a?.change ? { ...a.change, replan: a.replan } : null)
          .filter((c: any) => c && typeof c === 'object');
      } else {
        // 未订阅：沿用旅中实时对比（出发前快照 vs 实时快照）。
        // 走共享读取器：雷达同时打开时两个组件共享同一次请求。
        const data = (await fetchRiskSnapshot(city, {
          coordinate,
          baseline: baselineRef.current,
        })) as { changes?: RiskChange[] } | null;
        changes = Array.isArray(data?.changes) ? data.changes : [];
      }
      appendChanges(changes);
      if (subscribed && userId) await loadInbox();
      setStatusMessage((message) => /失败|不可用|超时/.test(message) ? '' : message);
    } catch (error) {
      setStatusMessage(riskSyncErrorMessage(error));
    } finally {
      setPolling(false);
      setLastSync(Date.now());
    }
  }, [city, coordinate, subscribed, userId, roomCode, appendChanges, loadInbox]);

  useEffect(() => {
    if (!enabled || !userId) return;
    let cancelled = false;
    loadInbox().catch((error) => {
      if (!cancelled) setStatusMessage(riskSyncErrorMessage(error));
    });
    return () => { cancelled = true; };
  }, [enabled, userId, loadInbox]);

  useEffect(() => {
    if (!enabled || !userId || !online) return;
    void loadInbox().catch(() => undefined);
  }, [enabled, userId, online, loadInbox]);

  useEffect(() => {
    if (!userId || !cacheLoaded) return;
    const persisted = items.map((item) => ({
      ...item,
      createdAt: item.ts,
      observedAt: item.observedAt || item.ts,
    }));
    const cached = loadRiskInboxCache(userId);
    saveRiskInboxCache(userId, { serverUnread, items: persisted, pending: cached?.pending || [] });
  }, [items, serverUnread, userId, cacheLoaded]);

  useEffect(() => {
    if (!enabled || !city) return;
    poll();
    const timer = setInterval(poll, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [enabled, city, poll]);

  // 订阅状态回读：进入页面时判断当前目的地是否已订阅
  useEffect(() => {
    if (!userId || !city) return;
    let cancelled = false;
    (async () => {
      try {
        const data = await apiJson<{ subscriptions?: Array<{ city?: string }> }>(
          `/api/v1/risk/subscriptions?user_id=${encodeURIComponent(userId)}`,
        );
        const list = Array.isArray(data?.subscriptions) ? data.subscriptions : [];
        if (cancelled) return;
        setSubscribed(list.some((s: any) => s?.city === city));
      } catch (error) {
        if (!cancelled) setStatusMessage(riskSyncErrorMessage(error));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, city]);

  const onSubscribe = useCallback(async () => {
    if (!userId || !city) return;
    setSubscriptionBusy(true);
    try {
      await apiJson(`/api/v1/risk/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: userId, city, coordinate }),
      });
      setSubscribed(true);
      setStatusMessage(`已订阅 ${city}：重大变化会在站内、浏览器通知及同行房间中提醒`);
      if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
        await Notification.requestPermission();
      }
    } catch (e) {
      setStatusMessage(e instanceof Error ? e.message : '订阅失败，请稍后重试');
    } finally {
      setSubscriptionBusy(false);
    }
  }, [userId, city, coordinate]);

  const onUnsubscribe = useCallback(async () => {
    if (!userId || !city) return;
    setSubscriptionBusy(true);
    try {
      await apiJson(`/api/v1/risk/unsubscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: userId, city }),
      });
      setSubscribed(false);
      setStatusMessage(`已取消 ${city} 风险订阅`);
    } catch (e) {
      setStatusMessage(e instanceof Error ? e.message : '取消订阅失败');
    } finally {
      setSubscriptionBusy(false);
    }
  }, [userId, city]);

  if (!city) return null;

  const activeRisk = items.some((i) => !snoozedIds.has(i.id) && (i.severity === 'HIGH' || i.severity === 'MEDIUM'));

  const content = (
    <>
      {/* 悬浮推送按钮 */}
      <div data-planner-risk={plannerLayout || undefined} className={portalHost ? 'risk-overview-trigger' : 'absolute bottom-24 right-6 z-40 flex items-center gap-3'}>
        <AnimatePresence>
          {unread > 0 && !open && !portalHost && (
            <motion.div
              key="latest-bubble"
              initial={{ opacity: 0, x: 12, scale: 0.9 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 12, scale: 0.9 }}
              className="bg-white/95 backdrop-blur-md border border-slate-200/80 shadow-xl rounded-xl px-3 py-2 max-w-[240px]"
            >
              {items[0] && (
                <div className="flex items-start gap-2">
                  {(() => {
                    const Icon = typeIcon(items[0].type);
                    return <Icon className="w-4 h-4 mt-0.5 shrink-0 text-slate-600" />;
                  })()}
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-800 leading-tight truncate">{items[0].title}</p>
                    <p className="text-[10px] text-slate-500 leading-snug mt-0.5 line-clamp-2">{items[0].detail}</p>
                  </div>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        <motion.button
          data-testid="risk-push-toggle"
          aria-label="旅中风险推送中心"
          aria-expanded={open}
          onClick={() => {
            const nextOpen = !open;
            setOpen(nextOpen);
            if (nextOpen) {
              void markPersistedNotificationsRead();
              setItems((previous) => previous.map((item) => item.id.startsWith('local:') && item.status === 'unread' ? { ...item, status: 'read' } : item));
            }
          }}
          whileTap={{ scale: 0.92 }}
          className={`relative p-3 rounded-2xl shadow-xl border transition-all cursor-pointer ${
            activeRisk
              ? 'bg-gradient-to-br from-rose-500 to-orange-500 text-white border-rose-400/40'
              : 'bg-white/95 backdrop-blur-md text-slate-700 border-slate-200/80 hover:text-orange-500'
          }`}
          title="查看出行提醒"
        >
          {activeRisk && !portalHost && <span className="absolute inset-0 rounded-2xl bg-rose-500/40 animate-ping opacity-30" />}
          {activeRisk ? <BellRing className="w-5 h-5 relative" /> : <Bell className="w-5 h-5 relative" />}
          {unread > 0 && (
            <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center border-2 border-white">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </motion.button>
      </div>

      {/* 推送中心面板 */}
      <AnimatePresence>
        {open && (
          <motion.div
            key="risk-push-panel"
            data-testid="risk-push-panel"
            data-planner-risk-panel={plannerLayout || undefined}
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.96 }}
            transition={{ type: 'spring', damping: 24 }}
            className={`${portalHost ? 'risk-overview-panel' : 'absolute bottom-44 right-6 z-40'} w-[340px] max-w-[calc(100vw-48px)] bg-white/95 backdrop-blur-2xl rounded-2xl shadow-2xl border border-slate-200/80 overflow-hidden flex flex-col`}
          >
            {/* 头部 */}
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between bg-slate-50/80">
              <div className="flex items-center gap-2">
                <ShieldAlert className={`w-4 h-4 ${activeRisk ? 'text-rose-500' : 'text-emerald-500'}`} />
                <div>
                  <h4 className="text-sm font-black text-slate-800 leading-none">旅中风险推送中心</h4>
              <p className="text-[10px] text-slate-400 font-medium mt-0.5 flex items-center gap-1">
                    {!online && <><span className="w-1.5 h-1.5 rounded-full bg-amber-500" />离线缓存模式 · </>}
                    {polling ? (
                      <>
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                        正在评估 {city} 实时风险…
                      </>
                    ) : (
                      <>
                        <Clock className="w-3 h-3" />
                        {lastSync ? `最近同步 ${relativeTime(lastSync)}` : '等待首次同步'}
                      </>
                    )}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1">
                {userId && (
                  <button
                    onClick={subscribed ? onUnsubscribe : onSubscribe}
                    disabled={subscriptionBusy}
                    className={`p-1.5 rounded-lg cursor-pointer transition-colors disabled:opacity-50 flex items-center gap-1 text-[10px] font-bold ${
                      subscribed
                        ? 'text-emerald-600 hover:bg-emerald-50'
                        : 'text-orange-700 hover:bg-orange-50'
                    }`}
                    title={subscribed ? '取消目的地风险订阅' : '订阅目的地风险监控'}
                  >
                    {subscribed ? <BellOff className="w-3.5 h-3.5" /> : <Rss className="w-3.5 h-3.5" />}
                    {subscribed ? '已订阅' : '订阅'}
                  </button>
                )}
                {userId && <button type="button" onClick={() => void togglePush()} disabled={pushBusy || pushState === 'unsupported' || pushState === 'disabled'} className={`rounded-lg px-2 py-1 text-[10px] font-bold ${pushState === 'subscribed' ? 'text-emerald-700 hover:bg-emerald-50' : 'text-slate-500 hover:bg-slate-100'} disabled:cursor-not-allowed disabled:opacity-50`} title={pushState === 'subscribed' ? '关闭浏览器通知' : '开启浏览器通知'}>{pushBusy ? '处理中…' : pushState === 'subscribed' ? '浏览器通知已开' : pushState === 'permission-denied' ? '权限已拒绝' : pushState === 'disabled' ? '站内通知' : '开启浏览器通知'}</button>}
                <button
                  onClick={() => setOpen(false)}
                  aria-label="关闭风险推送中心"
                  className="p-1.5 hover:bg-slate-200 rounded-lg text-slate-400 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* 列表 */}
            <div className="max-h-[320px] overflow-y-auto custom-scrollbar">
              {statusMessage && (
                <div className="flex items-center gap-2 border-b border-orange-100 bg-orange-50 px-4 py-2 text-[11px] font-bold leading-relaxed text-orange-800">
                  <span className="min-w-0 flex-1">{statusMessage}</span>
                  {/超时|失败|不可用/.test(statusMessage) && (
                    <button
                      type="button"
                      onClick={() => { void poll(); }}
                      disabled={polling}
                      className="shrink-0 rounded-md border border-orange-300 bg-white px-2 py-0.5 text-[10px] font-bold text-orange-700 transition-colors hover:bg-orange-100 disabled:opacity-50"
                    >
                      {polling ? '同步中…' : '重试'}
                    </button>
                  )}
                </div>
              )}
              {items.length === 0 ? (
                <div className="py-10 flex flex-col items-center gap-2 text-center">
                  <CheckCircle2 className="w-8 h-8 text-emerald-500" />
                  <p className="text-sm font-bold text-slate-700">旅途平安，暂无风险变更</p>
                  <p className="text-xs text-slate-400">系统每 {Math.round(POLL_INTERVAL_MS / 1000)} 秒自动评估一次天气、路况与安全情报。</p>
                </div>
              ) : (
                items.map((it) => {
                  const Icon = typeIcon(it.type);
                  const meta = SEVERITY_META[it.severity] || SEVERITY_META.LOW;
                  const expanded = expandedId === it.id;
                  const sourceLabel = it.source || '风险聚合服务';
                  const cityQuery = encodeURIComponent(it.city || city);
                  const observedLabel = it.observedAt ? new Date(it.observedAt).toLocaleString('zh-CN', { hour12: false }) : '时间未知';
                  const affectedNodes = Array.isArray(it.replan?.affected_nodes) ? it.replan!.affected_nodes : [];
                  const snoozed = snoozedIds.has(it.id);
                  // 只有后端明确给了受影响节点，才谈得上“其余不受影响”；没给节点不能当成没影响
                  const unaffectedNames = affectedNodes.length > 0
                    ? routeNodeNames.filter((name) => !affectedNodes.includes(name))
                    : [];
                  const scope = scopeText(affectedNodes, unaffectedNames);
                  return (
                    <div key={it.id} data-testid="risk-push-item" data-status={snoozed ? 'snoozed' : it.status} className={`px-4 py-3 border-b border-slate-50 flex items-start gap-3 hover:bg-slate-50/60 ${it.status === 'acknowledged' || snoozed ? 'opacity-70' : ''}`}>
                      <div className={`mt-0.5 p-1.5 rounded-lg border shrink-0 ${meta.badge}`}>
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-bold text-slate-800 leading-tight">{it.title}</p>
                          <span className="text-[9px] text-slate-400 shrink-0 font-medium">{relativeTime(it.ts)}</span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span data-testid="risk-severity-label" className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[9px] font-black ${meta.badge}`}>
                            {severityLabel(it.severity)}
                          </span>
                          <span data-testid="risk-confidence" className="text-[9px] font-bold text-slate-400">
                            {confidenceLabel({ estimated: it.estimated, severity: it.severity })}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 leading-snug mt-1">{it.detail}</p>
                        {scope && (
                          <p data-testid="risk-scope" className="mt-1 text-[10px] leading-snug text-slate-500">{scope}</p>
                        )}
                        {!snoozed && it.status !== 'acknowledged' && (
                          <p data-testid="risk-next-action" className="mt-1.5 rounded-md bg-slate-50 px-2 py-1 text-[10px] leading-relaxed text-slate-700">
                            <span className="font-black text-slate-800">现在需要做什么：</span>
                            {nextActionText({
                              severity: it.severity,
                              estimated: it.estimated,
                              hasReplan: Boolean(it.replan),
                              affectedCount: affectedNodes.length,
                            })}
                          </p>
                        )}
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[9px] text-slate-400">
                          <span>来源：{sourceLabel}</span>
                          <span>观测：{observedLabel}</span>
                          <button type="button" onClick={() => setExpandedId(expanded ? null : it.id)} className="inline-flex items-center gap-0.5 font-bold text-slate-500 hover:text-orange-700">
                            {expanded ? '收起证据' : '查看证据'} {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                          </button>
                        </div>
                        {expanded && (
                          <div className="mt-2 rounded-lg border border-slate-100 bg-slate-50/80 p-2 text-[10px] leading-relaxed text-slate-500">
                            <p>本条提醒来自已保存的风险快照，页面不会把估算数据当成实时事实。</p>
                            {it.signalSources && Object.entries(it.signalSources).map(([key, signal]) => (
                              <p key={key}>{key}：{signal.provider || '未提供'} · {signal.estimated ? '估算' : '实测'}{signal.retrieved_at ? ` · ${new Date(parseRiskTimestamp(signal.retrieved_at)).toLocaleString('zh-CN', { hour12: false })}` : ''}</p>
                            ))}
                            <div className="mt-1.5 flex flex-wrap gap-2">
                              <a href={`https://www.amap.com/search?query=${cityQuery}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-bold text-orange-700 hover:text-orange-900"><ExternalLink className="h-3 w-3" />高德查看目的地</a>
                              <a href={`https://ditu.amap.com/dir?city=${cityQuery}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-bold text-orange-700 hover:text-orange-900"><ExternalLink className="h-3 w-3" />高德规划路线</a>
                            </div>
                          </div>
                        )}
                        {snoozed ? (
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <p className="text-[10px] font-bold text-slate-500" data-testid="risk-push-snoozed">已暂缓 · 今天不再提醒，行程未改动</p>
                            <button type="button" data-testid="risk-action-unsnooze" onClick={() => toggleSnooze(it.id, false)} className="inline-flex min-h-7 items-center rounded-md border border-slate-200 bg-white px-2.5 text-[10px] font-bold text-slate-600 transition-colors hover:bg-slate-50">恢复提醒</button>
                          </div>
                        ) : it.status !== 'acknowledged' ? (
                          <>
                            <div className="mt-2 flex flex-wrap items-center gap-1.5" data-testid="risk-push-actions">
                              {it.replan && onReplan && (
                                <button type="button" data-testid="risk-action-replan" onClick={() => { setOpen(false); onReplan(it.replan); }} className="inline-flex min-h-7 items-center rounded-md bg-orange-50 px-2.5 text-[10px] font-bold text-orange-700 transition-colors hover:bg-orange-100">查看并确认重排提案</button>
                              )}
                              {!it.replan && onRequestReplan && (
                                <button type="button" data-testid="risk-action-replan-request" onClick={() => requestReplanFromItem(it)} className="inline-flex min-h-7 items-center rounded-md border border-orange-200 bg-white px-2.5 text-[10px] font-bold text-orange-700 transition-colors hover:bg-orange-50">按这条提醒重排剩余行程</button>
                              )}
                              {onOpenExecution && (
                                <button type="button" data-testid="risk-action-view-execution" onClick={openExecution} className="inline-flex min-h-7 items-center rounded-md border border-slate-200 bg-white px-2.5 text-[10px] font-bold text-slate-600 transition-colors hover:bg-slate-50">查看受影响的安排</button>
                              )}
                              <button type="button" data-testid="risk-action-ack" onClick={() => void acknowledgeNotification(it)} className="inline-flex min-h-7 items-center rounded-md border border-emerald-200 bg-white px-2.5 text-[10px] font-bold text-emerald-700 transition-colors hover:bg-emerald-50">标记已处理</button>
                              <button type="button" data-testid="risk-action-snooze" onClick={() => toggleSnooze(it.id, true)} className="inline-flex min-h-7 items-center rounded-md border border-slate-200 bg-white px-2.5 text-[10px] font-bold text-slate-600 transition-colors hover:bg-slate-50">暂不处理</button>
                            </div>
                            {!it.replan && onRequestReplan && (
                              <p className="mt-1 text-[9px] leading-relaxed text-slate-400">会先回到需求页，由你确认后再生成；不会自动改方案。</p>
                            )}
                          </>
                        ) : (
                          <p className="mt-2 text-[10px] font-bold text-emerald-700" data-testid="risk-push-acknowledged">已处理 · 这条提醒不再提示</p>
                        )}
                      </div>
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 mt-1.5 ${meta.dot}`} />
                    </div>
                  );
                })
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
  return portalHost ? createPortal(content, portalHost) : content;
}
