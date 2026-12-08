import test from 'node:test';
import assert from 'node:assert/strict';
import { readWorkspaceSnapshot, writeWorkspaceSnapshot } from './workspaceSnapshot.ts';
test('refresh retains the persisted trip identity without reusing another destination', () => {
  const data = new Map<string,string>();
  const old = Object.getOwnPropertyDescriptor(globalThis,'window');
  Object.defineProperty(globalThis,'window',{configurable:true,value:{sessionStorage:{getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>data.set(k,v),removeItem:(k:string)=>data.delete(k)}}});
  try {
    writeWorkspaceSnapshot('user','room',{destination:'武威',dynamicRoutes:[{name:'文庙',day:1}],planVariants:[],activePlanId:'primary',planLedgers:{},isFallbackRoute:false,targetCityInfo:{name:'武威'},budgetData:null,planGovernance:null,workspaceLayer:'plan',activeDayIndex:0,savedTripId:'trip-1',planningDraft:{city:'武威',days:4,date:'2026-12-20',travelers:2,party:'朋友',transport:'walk',styles:['人文古迹'],weights:{人文古迹:8},pins:['文庙']},planningNotes:'走慢一点'});
    assert.equal(readWorkspaceSnapshot('user','room','武威市')?.savedTripId,'trip-1');
    const restored=readWorkspaceSnapshot('user','room','武威市');
    assert.equal(restored?.planningDraft?.days,4);
    assert.equal(restored?.planningDraft?.travelers,2);
    assert.deepEqual(restored?.planningDraft?.pins,['文庙']);
    assert.equal(restored?.planningNotes,'走慢一点');
    assert.equal(readWorkspaceSnapshot('user','room','西安'),null);
  } finally { if(old) Object.defineProperty(globalThis,'window',old); else Reflect.deleteProperty(globalThis,'window'); }
});
