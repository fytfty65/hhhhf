'use client';

import { useEffect, useState } from 'react';
import type { Map as LibreMap, LayerSpecification, MapSourceDataEvent, ErrorEvent as MapErrorEvent } from 'maplibre-gl';
import type { Season } from '../lib/season';
import { STUDIO_PAPER, gcjToWgs, wgsToGcj } from '../lib/studioCartography';

const SOURCE = 'studio-paper-vector';
const layerIds = ['paper', 'landcover', 'landuse', 'park', 'water', 'waterway', 'buildings', 'road-edge', 'roads', 'rail'];
// A local, deliberately label-free style. Keep real geographic geometry and
// provider credit; no generated roads, image filters or copied map artwork.
export function useStudioBasemap(map: LibreMap | null, season: Season = 'spring', enabled = false) {
  const [vector, setVector] = useState(false);
  useEffect(() => {
    if (!map || !enabled) return;
    let active = false, errors = 0;
    const underlays = ['layer-normal', 'layer-fallback-normal', 'layer-fallback-osm'];
    const previousVisibility = new Map<string, 'visible' | 'none'>();
    map.getContainer().dataset.studioBasemap = 'loading';
    map.addSource(SOURCE, { type: 'vector', url: '/api/studio-map', attribution: '<a href="https://openfreemap.org/">OpenFreeMap</a> · © <a href="https://openmaptiles.org/">OpenMapTiles</a> · © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' });
    const spec = (id: string, type: string, sourceLayer: string, paint: object, extra = {}): LayerSpecification => ({ id: `studio-base-${id}`, type, source: SOURCE, 'source-layer': sourceLayer, paint, ...extra } as LayerSpecification);
    const roadWidth = ['interpolate', ['linear'], ['zoom'], 9, .5, 12, 1.5, 15, 5, 18, 15];
    const layers: LayerSpecification[] = [
      { id: 'studio-base-paper', type: 'background', paint: { 'background-color': '#fdfbf9', 'background-opacity': 0 } },
      spec('landcover', 'fill', 'landcover', { 'fill-color': '#e6ebde', 'fill-opacity': .35 }),
      spec('landuse', 'fill', 'landuse', { 'fill-color': '#e6ebde', 'fill-opacity': .5 }, { filter: ['in', 'class', 'park', 'cemetery', 'grass', 'garden', 'recreation_ground'] }),
      spec('park', 'fill', 'park', { 'fill-color': '#e6ebde', 'fill-opacity': .65 }),
      spec('water', 'fill', 'water', { 'fill-color': '#c1d4d3', 'fill-opacity': .9 }),
      spec('waterway', 'line', 'waterway', { 'line-color': '#c1d4d3', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1, 14, 3, 18, 9] }),
      spec('buildings', 'fill', 'building', { 'fill-color': '#e3dfd7', 'fill-opacity': .38 }, { minzoom: 14 }),
      spec('road-edge', 'line', 'transportation', { 'line-color': '#cbc4bd', 'line-opacity': .82, 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.7, 12, 2.9, 15, 6.6, 18, 17] }, { filter: ['!in', 'class', 'rail', 'transit', 'path'], layout: { 'line-cap': 'round', 'line-join': 'round' } }),
      spec('roads', 'line', 'transportation', { 'line-color': '#fffefd', 'line-width': roadWidth }, { filter: ['!in', 'class', 'rail', 'transit', 'path'], layout: { 'line-cap': 'round', 'line-join': 'round' } }),
      spec('rail', 'line', 'transportation', { 'line-color': '#b9c2bc', 'line-width': .65, 'line-dasharray': [3, 4], 'line-opacity': .5 }, { filter: ['==', 'class', 'rail'] }),
    ];
    const before = map.getLayer('studio-comfort-line') ? 'studio-comfort-line' : undefined;
    layers.forEach(layer => map.addLayer(layer, before));
    const switchBase = (next: boolean) => {
      if (next === active) return;
      active = next;
      for (const id of underlays) {
        if (!map.getLayer(id)) continue;
        if (next) previousVisibility.set(id, map.getLayoutProperty(id, 'visibility') as 'visible' | 'none' || 'visible');
        map.setLayoutProperty(id, 'visibility', next ? 'none' : previousVisibility.get(id) || 'visible');
      }
      const center = map.getCenter().toArray() as [number, number];
      map.jumpTo({ center: next ? gcjToWgs(center) : wgsToGcj(center) });
      map.setPaintProperty('studio-base-paper', 'background-opacity', next ? 1 : 0);
      for (const id of layerIds.slice(1)) map.setLayoutProperty(`studio-base-${id}`, 'visibility', next ? 'visible' : 'none');
      map.getContainer().dataset.studioBasemap = next ? 'vector' : 'fallback';
      setVector(next);
    };
    const loaded = (event: MapSourceDataEvent) => {
      // Only promote a source after an actual tile was decoded, never TileJSON alone.
      if (event.sourceId === SOURCE && event.tile?.state === 'loaded') { errors = 0; switchBase(true); }
    };
    const failed = (event: MapErrorEvent & { sourceId?: string }) => { if (event.sourceId === SOURCE && ++errors >= 3) { switchBase(false); map.getContainer().dataset.studioBasemap = 'fallback'; } };
    map.on('sourcedata', loaded); map.on('error', failed);
    const timer = setTimeout(() => { if (!active) map.getContainer().dataset.studioBasemap = 'fallback'; }, 12000);
    return () => {
      clearTimeout(timer); map.off('sourcedata', loaded); map.off('error', failed);
      try { for (const id of [...layerIds].reverse()) if (map.getLayer(`studio-base-${id}`)) map.removeLayer(`studio-base-${id}`); if (map.getSource(SOURCE)) map.removeSource(SOURCE); } catch { /* map may already be disposed */ }
    };
  }, [map, enabled]);

  useEffect(() => {
    if (!map || !enabled || !map.getLayer('studio-base-paper')) return;
    const palette = STUDIO_PAPER[season];
    for (const [id, property, value] of [
      ['paper', 'background-color', palette.paper], ['landcover', 'fill-color', palette.park],
      ['landuse', 'fill-color', palette.park], ['park', 'fill-color', palette.park],
      ['water', 'fill-color', palette.water], ['waterway', 'line-color', palette.water],
      ['road-edge', 'line-color', palette.road],
    ] as const) map.setPaintProperty(`studio-base-${id}`, property, value);
  }, [map, season, enabled]);
  return vector;
}
