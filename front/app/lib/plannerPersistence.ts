import { apiFetch } from './apiClient.ts';

export interface TripSavePayload {
  user_id: string; title: string; dest_city: string; content: string; days: number; travelers: number;
}

/** Match the gateway's create/update contract; a 200 alone is not a save receipt. */
export async function savePlannerTrip(existingId: string, payload: TripSavePayload, request: typeof apiFetch = apiFetch): Promise<string> {
  const response = await request(existingId ? `/api/user/trip/${encodeURIComponent(existingId)}/content` : '/api/user/trip', {
    method: existingId ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), timeoutMs: 15000,
  });
  let data: { error?: string; trip_id?: unknown };
  try { data = await response.json(); } catch { throw new Error('未收到有效的保存确认，请稍后重试'); }
  if (!response.ok) throw new Error(data?.error || '行程暂时未能保存');
  if (typeof data?.trip_id !== 'string' || !data.trip_id.trim()) throw new Error('未收到保存确认，请稍后重试');
  if (existingId && data.trip_id.trim() !== existingId) throw new Error('保存的行程与当前行程不一致，请刷新后重试');
  return data.trip_id.trim();
}
