export type ChinaFeature = GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon, { adcode: number | string; name: string }>;
export type ChinaCollection = GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, ChinaFeature['properties']>;

/** d3 spherical polygons use clockwise exteriors, unlike the source GeoJSON.
 * Reverse ring traversal only; retain every coordinate and the original assets. */
export function chinaGlobeFeatures(features: ChinaFeature[]): ChinaFeature[] {
  const orient = (rings: GeoJSON.Position[][]) => rings.map((ring, index) => {
    const area = ring.slice(1).reduce((sum, b, i) => sum + ring[i][0]*b[1]-b[0]*ring[i][1],0);
    return (index === 0 ? area > 0 : area < 0) ? [...ring].reverse() : [...ring];
  });
  return features.map(feature => ({...feature, properties:{...feature.properties}, geometry:feature.geometry.type === 'Polygon'
    ? {type:'Polygon', coordinates:orient(feature.geometry.coordinates)}
    : {type:'MultiPolygon', coordinates:feature.geometry.coordinates.map(orient)} }));
}

/** Keep each supplied island/ring separate. Never join the end of one island to
 * the start of another, or simplify small islands away at globe scale. */
export function boundaryLinePositions(features: ChinaFeature[], project: (lat:number, lng:number) => {x:number;y:number;z:number}): number[] {
  const positions: number[] = [], seen = new Set<string>();
  for (const feature of features) {
    const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    for (const polygon of polygons) for (const ring of polygon) {
      for (let i = 1; i < ring.length; i++) {
        const a = ring[i-1], b = ring[i];
        if (![...a,...b].every(Number.isFinite)) continue;
        const key = [a.join(','),b.join(',')].sort().join('|');
        if (seen.has(key)) continue;
        seen.add(key);
        const steps = Math.max(1, Math.ceil(Math.max(Math.abs(b[0]-a[0]), Math.abs(b[1]-a[1]))));
        for (let j=0; j<steps; j++) {
          for (const t of [j/steps,(j+1)/steps]) {
            const p=project(a[1]+(b[1]-a[1])*t,a[0]+(b[0]-a[0])*t);
            positions.push(p.x,p.y,p.z);
          }
        }
      }
    }
  }
  return positions;
}

export function chinaFillColor(accent: string, maritime: boolean) {
  const hex = accent.replace('#','');
  const rgb = [0,2,4].map(i=>parseInt(hex.slice(i,i+2),16));
  return `rgba(${rgb.join(',')},${maritime ? .8 : .13})`;
}
