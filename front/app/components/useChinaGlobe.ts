'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { BufferGeometry, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments } from 'three';
import type { GlobeMethods } from 'react-globe.gl';
import { boundaryLinePositions, chinaGlobeFeatures, type ChinaCollection, type ChinaFeature } from '../lib/chinaBoundaries';

export function useChinaGlobe(globe: RefObject<GlobeMethods | undefined>, ready: boolean, accent: string) {
  const [data,setData]=useState<{national:ChinaFeature[];provinces:ChinaFeature[]}|null>(null);
  const [error,setError]=useState(false);
  const materials=useRef<LineBasicMaterial[]>([]);
  useEffect(() => {
    const abort = new AbortController();
    Promise.all(['/globe/china-national.geo.json','/globe/china-provinces.geo.json'].map(async url => {
      // Static, same-origin assets must bypass the authenticated backend gateway.
      // eslint-disable-next-line no-restricted-syntax
      const response=await fetch(url,{signal:abort.signal});
      if (!response.ok) throw new Error('Boundary data unavailable');
      const collection=await response.json() as ChinaCollection;
      if (collection.type !== 'FeatureCollection' || !collection.features?.length) throw new Error('Invalid boundary data');
      return chinaGlobeFeatures(collection.features);
    })).then(([national,provinces]) => { if(!abort.signal.aborted) setData({national,provinces}); }).catch(()=>{if(!abort.signal.aborted)setError(true);});
    return ()=>abort.abort();
  },[]);
  useEffect(() => {
    const g=globe.current;
    if (!g || !ready || !data) return;
    const overlay=new Group(); overlay.name='china-boundaries';
    const layers=[{features:data.provinces.filter(f=>f.properties.adcode!=='100000_JD'),opacity:.28,altitude:.004},{features:data.national,opacity:.95,altitude:.006}];
    const resources=layers.map(layer=>{
      const geometry=new BufferGeometry();
      geometry.setAttribute('position',new Float32BufferAttribute(boundaryLinePositions(layer.features,(lat,lng)=>g.getCoords(lat,lng,layer.altitude)),3));
      const material=new LineBasicMaterial({color:'#687fa9',transparent:true,opacity:layer.opacity,depthWrite:false});
      const lines=new LineSegments(geometry,material); lines.renderOrder=2;
      overlay.add(lines); return {geometry,material};
    });
    materials.current=resources.map(r=>r.material);
    g.scene().add(overlay);
    return ()=>{g.scene().remove(overlay);resources.forEach(({geometry,material})=>{geometry.dispose();material.dispose();});materials.current=[];};
  },[data,ready,globe]);
  useEffect(()=>{materials.current.forEach(m=>m.color.set(accent).multiplyScalar(.72));},[accent,data,ready]);
  return {features:data?.provinces ?? [],loaded:!!data,error};
}
