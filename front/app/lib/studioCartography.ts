import type { StudioPin } from './planningStudio.ts';
import type { Season } from './season.ts';

export type Coordinate = [number, number];
export const STUDIO_PAPER = {
  spring: { paper: '#fdfbf9', park: '#e6ebde', water: '#c1d4d3', road: '#cbc4bd', ink: '#5a2130' },
  summer: { paper: '#f9fbf9', park: '#e1eae2', water: '#bed3d0', road: '#bfc9c3', ink: '#143a32' },
  autumn: { paper: '#fbf8f3', park: '#eae7d7', water: '#c8d3cc', road: '#cec5b5', ink: '#5c2d18' },
  winter: { paper: '#f6f8fc', park: '#e5eae8', water: '#ccd7e1', road: '#c5cbd4', ink: '#2e2852' },
} satisfies Record<Season, Record<string, string>>;

// Existing editorial points use the AMap/GCJ-02 coordinate system. The optional
// OSM vector base uses WGS84. Conversion is display-only; submissions stay intact.
function gcjOffset([lng, lat]: Coordinate): Coordinate {
  if (lng < 72.004 || lng > 137.8347 || lat < .8293 || lat > 55.8271) return [0, 0];
  const x = lng - 105, y = lat - 35, p = Math.PI;
  let dy = -100 + 2*x + 3*y + .2*y*y + .1*x*y + .2*Math.sqrt(Math.abs(x));
  let dx = 300 + x + 2*y + .1*x*x + .1*x*y + .1*Math.sqrt(Math.abs(x));
  const wave = (Math.sin(6*x*p)*20 + Math.sin(2*x*p)*20)*2/3;
  dy += wave + (20*Math.sin(y*p)+40*Math.sin(y/3*p))*2/3 + (160*Math.sin(y/12*p)+320*Math.sin(y*p/30))*2/3;
  dx += wave + (20*Math.sin(x*p)+40*Math.sin(x/3*p))*2/3 + (150*Math.sin(x/12*p)+300*Math.sin(x/30*p))*2/3;
  const rad = lat/180*p, magic = 1 - .006693421622965943 * Math.sin(rad)**2;
  return [dx*180/(6378245/Math.sqrt(magic)*Math.cos(rad)*p), dy*180/((6378245*(1-.006693421622965943))/(magic*Math.sqrt(magic))*p)];
}
export function gcjToWgs(point: Coordinate): Coordinate {
  let result: Coordinate = [...point];
  for (let i = 0; i < 4; i++) {
    const delta = gcjOffset(result);
    result = [point[0]-delta[0], point[1]-delta[1]];
  }
  return result;
}
export function wgsToGcj(point: Coordinate): Coordinate {
  const delta = gcjOffset(point);
  return [point[0]+delta[0], point[1]+delta[1]];
}

/** Approximate walking inspiration areas, NOT administrative or park boundaries.
 * Real polygon data can replace this fallback through StudioPin.outline.
 * Size is in ground metres and is bounded by neighbouring inspiration points.
 */
export function inspirationOutline(pin: StudioPin, neighbours: StudioPin[]): Coordinate[] {
  if (pin.outline?.length && pin.outline.length >= 3) return pin.outline;
  const cos = Math.cos(pin.lnglat[1]*Math.PI/180);
  // A loose walking catchment in ground metres, clipped at neighbour bisectors.
  // This is an explicitly labelled suggestion, never a fabricated POI boundary.
  const radius = pin.style === '自然风光' ? 1250 : 1550;
  const others = neighbours.filter(p=>p.name!==pin.name).map(p=>({x:(p.lnglat[0]-pin.lnglat[0])*111320*cos,y:(p.lnglat[1]-pin.lnglat[1])*111320}));
  const angle=-.24, c=Math.cos(angle), s=Math.sin(angle);
  let shape=[[-1,-.78],[.85,-1],[1,.8],[-.92,1]].map(([x,y])=>({x:(x*c-y*s)*radius,y:(x*s+y*c)*radius}));
  // Clip the walking envelope against neighbouring catchments, keeping a small
  // gap. The resulting polygons stay anchored through every camera change.
  for(const p of others) {
    if(Math.hypot(p.x,p.y)<1)continue;
    const limit=(p.x*p.x+p.y*p.y)*.44, next:typeof shape=[];
    for(let i=0;i<shape.length;i++) {
      const a=shape[i],b=shape[(i+1)%shape.length],da=a.x*p.x+a.y*p.y-limit,db=b.x*p.x+b.y*p.y-limit;
      if(da<=0)next.push(a);
      if((da<=0)!==(db<=0)){const t=da/(da-db);next.push({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});}
    }
    shape=next;
  }
  return shape.map(p=>[pin.lnglat[0]+p.x/(111320*cos),pin.lnglat[1]+p.y/111320]);
}

export function roundedOutline(points: { x: number; y: number }[]): string {
  if (points.length < 3) return '';
  const toward = (a: typeof points[number], b: typeof points[number]) => `${(a.x+(b.x-a.x)*.18).toFixed(1)},${(a.y+(b.y-a.y)*.18).toFixed(1)}`;
  return `M${toward(points[0],points.at(-1)!)} `+points.map((p, i) => `Q${p.x.toFixed(1)},${p.y.toFixed(1)} ${toward(p,points[(i+1)%points.length])} L${toward(points[(i+1)%points.length],p)}`).join(' ')+' Z';
}

export function seasonForDeparture(date: string): Season | null {
  const month = Number(/^\d{4}-(\d{2})-\d{2}$/.exec(date)?.[1]);
  return month >= 3 && month <= 5 ? 'spring' : month >= 6 && month <= 8 ? 'summer' : month >= 9 && month <= 11 ? 'autumn' : month === 12 || month === 1 || month === 2 ? 'winter' : null;
}

export function mapScale(metresPerPixel: number, maxWidth = 110) {
  const target = metresPerPixel*maxWidth;
  const magnitude = 10**Math.floor(Math.log10(target));
  const metres = [1, 2, 5, 10].map(n => n*magnitude).filter(n => n <= target).at(-1) || magnitude;
  return { width: metres/metresPerPixel, label: metres >= 1000 ? `${metres/1000} km` : `${metres} m` };
}
