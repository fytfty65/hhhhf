import type { Season } from './season';

/** Visual themes only: these colors never imply a destination's current weather. */
export const GLOBE_SEASONS: Record<Season, { accent: string; land: string; sea: string; light: string; sky: string; title: string; subtitle: string }> = {
  spring: { accent:'#a05f71', land:'#eadfd0', sea:'#afc9c3', light:'#fff4e9', sky:'#e8eeea', title:'循着春光，遇见世界。', subtitle:'花开有时，出发有你' },
  summer: { accent:'#3d776c', land:'#e6e2bd', sea:'#94c1c3', light:'#fff4d5', sky:'#e4f1ec', title:'去山海，等一阵风。', subtitle:'把长夏，留给辽阔的远方' },
  autumn: { accent:'#aa6a3d', land:'#ebd5b0', sea:'#b7c5bc', light:'#ffe5bb', sky:'#f5e8d5', title:'慢一点，收藏山河。', subtitle:'沿着秋色，拾起旅途的金光' },
  winter: { accent:'#687fa9', land:'#edf0ef', sea:'#aec3d8', light:'#eef4ff', sky:'#e4eaf8', title:'雪落山河，心向远方。', subtitle:'在安静的季节，遇见新的风景' },
};

export function routeLineFeatures(stops: { lnglat: [number, number] }[]) {
  return stops.slice(1).flatMap((stop, i) => {
    const start = stops[i].lnglat, end = stop.lnglat;
    const valid = (p: unknown): p is [number, number] => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])) && Math.abs(Number(p[0])) <= 180 && Math.abs(Number(p[1])) <= 90;
    if (!valid(start) || !valid(end)) return [];
    // Unwrap short hops across the date line instead of drawing around the world.
    const endLng = Number(start[0]) + ((Number(end[0]) - Number(start[0]) + 540) % 360 - 180);
    return [{ type:'Feature' as const, properties:{ from:i, to:i + 1 }, geometry:{ type:'LineString' as const, coordinates:[[Number(start[0]), Number(start[1])], [endLng, Number(end[1])]] } }];
  });
}

/** Screen-space grouping keeps real map positions, and keeps original stop ids. */
export function clusterRoutePins(points: { x:number; y:number; index:number }[], distance = 34) {
  const groups: typeof points[] = [];
  for (const point of points) {
    const group = groups.find(g => Math.hypot(g[0].x - point.x, g[0].y - point.y) < distance);
    if (group) group.push(point); else groups.push([point]);
  }
  return groups.map(group => group.map(p => p.index));
}

export function globeAltitude(width: number, height: number) {
  return width < 720 ? Math.max(3.4, height / width * 2.35) : width < 1120 ? 3.1 : 2.75;
}
