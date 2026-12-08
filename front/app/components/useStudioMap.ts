'use client';

import { useEffect, useRef } from 'react';
import * as ml from 'maplibre-gl';
import { comfortRing, type StudioPin } from '../lib/planningStudio';
import { gcjToWgs, inspirationOutline } from '../lib/studioCartography';

export type StudioMapOptions = { center:[number,number]; radius:number; color:string; label:string; pins:StudioPin[]; onPin:(name:string)=>void; disabled?:boolean; highlighted?:string|null; generating?:boolean };
export function useStudioMap(map:ml.Map|null, options?:StudioMapOptions, vector=false) {
  const latest=useRef(options); latest.current=options;
  const previousRadius=useRef(options?.radius ?? 12);
  const centerKey=JSON.stringify(options?.center);
  const locationsKey=options?.pins.map(p=>`${p.name}:${p.lnglat.join(',')}`).sort().join('|');
  useEffect(()=>{
    if(!map || !options) return;
    const {radius,color,label}=options;
    const center=vector?gcjToWgs(options.center):options.center;
    const sourceId='studio-comfort';
    const data=(r:number):GeoJSON.Feature<GeoJSON.Polygon>=>({type:'Feature',properties:{},geometry:{type:'Polygon',coordinates:[comfortRing(center,r)]}});
    if(!map.getSource(sourceId)) {
      map.addSource(sourceId,{type:'geojson',data:data(previousRadius.current)});
      map.addLayer({id:'studio-comfort-line',type:'line',source:sourceId,paint:{'line-color':color,'line-width':1.2,'line-opacity':.58,'line-dasharray':[5,6]}});
    }
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame=0; const start=performance.now(), from=previousRadius.current;
    const animate=(now:number)=>{const t=reduced?1:Math.min(1,(now-start)/450); (map.getSource(sourceId) as ml.GeoJSONSource)?.setData(data(from+(radius-from)*(1-(1-t)**3))); if(t<1)frame=requestAnimationFrame(animate);};
    frame=requestAnimationFrame(animate); previousRadius.current=radius;
    const rangeBounds=new ml.LngLatBounds(); comfortRing(center,radius).forEach(p=>rangeBounds.extend(p as [number,number]));
    const focusBounds=new ml.LngLatBounds();
    const pins=latest.current?.pins||[];
    pins.forEach(p=>focusBounds.extend(vector?gcjToWgs(p.lnglat):p.lnglat));
    if(!pins.length)focusBounds.extend(center);
    // First show readable neighbourhoods; range overview reveals the complete,
    // geographically truthful 12/20/35km ring without shrinking every label.
    const focusCenter=focusBounds.getCenter();
    const halfLng=Math.max(.018,(focusBounds.getEast()-focusBounds.getWest())*.55);
    const halfLat=Math.max(.014,(focusBounds.getNorth()-focusBounds.getSouth())*.55);
    const factor=Math.max(.85,Math.sqrt(radius/12));
    const focus=new ml.LngLatBounds([focusCenter.lng-halfLng*factor,focusCenter.lat-halfLat*factor],[focusCenter.lng+halfLng*factor,focusCenter.lat+halfLat*factor]);
    let overview=false;
    const tag=document.createElement('button'); tag.type='button'; tag.className='studio-ring-label';
    const refreshTag=()=>{tag.textContent=`${label} · ${radius} km ${overview?'返回街区 ↗':'查看范围 ↗'}`;tag.setAttribute('aria-label',overview?'返回街区视野':`查看${radius}公里参考范围`);tag.setAttribute('aria-pressed',String(overview));};
    const fit=(animate=false)=>map.fitBounds(overview?rangeBounds:focus,{padding:{top:130,bottom:88,left:40,right:40},duration:animate&&!reduced?500:0,maxZoom:14.3});
    tag.onclick=()=>{overview=!overview;refreshTag();fit(true);};
    tag.onmousedown=e=>e.stopPropagation();
    refreshTag();map.getCanvasContainer().append(tag);fit();
    const resize=()=>fit();map.on('resize',resize);
    return ()=>{cancelAnimationFrame(frame);map.off('resize',resize);tag.remove();};
  },[map,centerKey,locationsKey,options?.radius,options?.label,vector]);
  useEffect(()=>{if(map?.getLayer('studio-comfort-line')&&options)map.setPaintProperty('studio-comfort-line','line-color',options.color);},[map,options?.color]);
  const pinsKey=JSON.stringify(options?.pins);
  useEffect(()=>{
    if(!map||!options||!vector)return;
    const id='studio-neighbourhoods';
    const data:GeoJSON.FeatureCollection={type:'FeatureCollection',features:options.pins.map(pin=>{
      const ring=inspirationOutline(pin,options.pins).map(gcjToWgs);ring.push(ring[0]);
      return {type:'Feature',properties:{selected:Boolean(pin.selected)},geometry:{type:'Polygon',coordinates:[ring]}};
    })};
    if(map.getSource(id))(map.getSource(id) as ml.GeoJSONSource).setData(data);
    else {
      map.addSource(id,{type:'geojson',data});
      // Ink underneath the road network keeps streets crisp and readable.
      map.addLayer({id,type:'fill',source:id,paint:{'fill-color':options.color,'fill-opacity':['case',['get','selected'],.09,.02]}},map.getLayer('studio-base-road-edge')?'studio-base-road-edge':undefined);
    }
    map.setPaintProperty(id,'fill-color',options.color);
  },[map,vector,pinsKey,options?.color]);
  useEffect(()=>()=>{if(!map)return;try{if(map.getLayer('studio-neighbourhoods'))map.removeLayer('studio-neighbourhoods');if(map.getSource('studio-neighbourhoods'))map.removeSource('studio-neighbourhoods');}catch{}},[map,vector]);
  useEffect(()=>()=>{if(!map)return;try{if(map.getLayer('studio-comfort-line'))map.removeLayer('studio-comfort-line');if(map.getSource('studio-comfort'))map.removeSource('studio-comfort');}catch{}},[map]);
}
