/** Presentation helpers: never invent a price, photo, or navigable route. */
export function plannerCost(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '费用待确认';
  if (typeof value === 'number' && !Number.isFinite(value)) return '费用待确认';
  const text = String(value).trim();
  if (!text || /^(null|undefined|未知|待定|待确认|暂无供应商数据)$/i.test(text)) return '费用待确认';
  if (/^\d+(\.\d+)?$/.test(text)) return Number(text) === 0 ? '免费' : `约 ¥${text}`;
  return text;
}
export function plannerCategory(value?: string): string {
  if (!value) return '探索';
  const labels: Record<string,string> = { attraction: '风景', scenic: '风景', sightseeing: '风景', food: '寻味', dining: '寻味', restaurant: '寻味', hotel: '住宿', accommodation: '住宿', lodging: '住宿', culture: '人文', museum: '博物馆', transport: '交通', other: '探索' };
  return labels[value.toLowerCase()] || (/^[a-z_]+$/i.test(value) ? '探索' : value);
}
export function plannerPhoto(photos?: string[]): string | undefined {
  if (!Array.isArray(photos)) return undefined;
  return photos?.find(src => typeof src === 'string' && (/^https:\/\//i.test(src) || /^\/(?!\/)/.test(src)));
}

export function plannerTime(value?: string): string {
  const text = String(value || '').replace(/：/g, ':');
  const clocks = text.match(/(?:[01]?\d|2[0-3]):[0-5]\d/g);
  if (clocks) return clocks.slice(0, 2).map(clock => clock.padStart(5, '0')).join('–');
  return text.replace(/^Day\s*\d+\s*\|\s*/i, '').trim() || '时间待安排';
}

export function travelerName(name?: string, fallback = '同行伙伴'): string {
  const text = name?.trim();
  return text && !/^[0-9a-f]{8}(?:-?[0-9a-f]{4}){3}-?[0-9a-f]{12}$/i.test(text) ? text : fallback;
}

export type ArrivalLeg = {
  from_last_stop?:boolean;
  origin: string; from_hotel: boolean; label: string;
  depart?: string; arrive?: string | null; minutes?: number;
  source: 'route' | 'estimate' | 'unknown' | 'connection';
};

export function legSummary(leg: ArrivalLeg) {
  if (!leg.minutes || !leg.depart) return leg.label;
  if (!leg.arrive) return '当天无法抵达，请调整转场安排';
  const hours = Math.floor(leg.minutes / 60), mins = leg.minutes % 60;
  const duration = [hours && hours + '小时', mins && mins + '分'].filter(Boolean).join('');
  return [leg.label, leg.source === 'route' ? '路线参考' : '估算', duration].join(' · ');
}

// Retain gaps and the requested end date even when a provider could not cover a day.
export function journeyDays(routes: { day?: number; trip_days?: number }[]): number[] {
  const extent = routes.reduce((max, node) => {
    const day = Number(node.day);
    const count = Number(node.trip_days);
    return Math.max(max, Number.isInteger(day) && day <= 366 ? day : 1, Number.isInteger(count) && count <= 366 ? count : 1);
  }, 1);
  return Array.from({ length: extent }, (_, index) => index + 1);
}
