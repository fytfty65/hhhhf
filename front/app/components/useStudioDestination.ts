'use client';
import { useEffect, useState } from 'react';
import { apiRequest, ApiRequestError } from '../lib/apiClient';
import { studioCity, studioPins } from '../lib/planningStudio';
import { destinationPins, validDestinationCoordinate, type StudioDestination } from '../lib/studioDestination';

const cache = new Map<string,{time:number;data:StudioDestination}>();
export function useStudioDestination(city:string, authenticated:boolean) {
  const [result,setResult]=useState<{query:string;data?:StudioDestination;loading:boolean;error:string}>({query:'',loading:false,error:''});
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    if(!city.trim()||!authenticated)return;
    const saved=cache.get(city);
    if(saved&&Date.now()-saved.time<900000){setResult({query:city,data:saved.data,loading:false,error:''});return;}
    const controller=new AbortController();let current=true;
    setResult({query:city,loading:true,error:''});
    apiRequest<StudioDestination>('/api/v1/amap/destination',{query:{query:city},signal:controller.signal,timeoutMs:22000,retries:0})
      .then(data=>{
        if(!current)return;
        if(!data.available)throw new Error(data.message||'暂未取得目的地数据');
        if(!validDestinationCoordinate(data.center))throw new Error('目的地坐标暂不可用');
        if((data.places||[]).length){if(cache.size>=50)cache.delete(cache.keys().next().value!);cache.set(city,{time:Date.now(),data});}
        setResult({query:city,data,loading:false,error:''});
      }).catch(error=>{if(current)setResult({query:city,loading:false,error:error instanceof ApiRequestError?(error.status===401?'请重新登录后再查找目的地':'地点检索暂时不可用，请稍后重试'):error instanceof Error?error.message:'地点服务暂时不可用'});});
    return()=>{current=false;controller.abort();};
  },[city,authenticated,attempt]);
  const active=authenticated&&result.query===city?result:undefined;
  const curated=studioCity(city), live=active?.data;
  return {
    destination:live?.center?{center:live.center}:curated,
    pins:live?destinationPins(live):studioPins(city),
    loading:Boolean(active?.loading),
    live:Boolean(live),
    label:live?.resolvedLabel||city,
    note:active?.loading?'正在查找目的地与附近地点…':live?(live.message||'地点来自高德检索'):curated?'精选地点 · 非实时检索':!authenticated?'登录后可检索城市、区县或具体地点':active?.error||'输入完整目的地名称，展开当地地图',
    retry:()=>setAttempt(n=>n+1),
  };
}
