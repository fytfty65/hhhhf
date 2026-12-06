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
