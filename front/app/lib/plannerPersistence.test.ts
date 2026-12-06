import test from 'node:test';
import assert from 'node:assert/strict';
import { savePlannerTrip } from './plannerPersistence.ts';
const trip = { user_id:'u1', title:'武威三日行程', dest_city:'武威', content:JSON.stringify({routes:[{name:'武威文庙',day:1}]}), days:3, travelers:2 };
test('saving edits retains the trip ID used by budgets and visit records', async () => {
  const requests: {path:string;method?:string;body?:unknown}[]=[];
  const request = async (path:string, options: {method?:string;body?:unknown} = {}) => {
    requests.push({path,...options}); return new Response(JSON.stringify({trip_id:'trip-1'}));
  };
  const id=await savePlannerTrip('',trip,request);
  assert.equal(await savePlannerTrip(id,{...trip,title:'新的安排'},request),id);
  assert.equal(requests[0].path,'/api/user/trip');
  assert.equal(requests[0].method,'POST');
  assert.equal(requests[1].path,'/api/user/trip/trip-1/content');
  assert.equal(requests[1].method,'PUT');
  assert.equal(JSON.parse(String(requests[1].body)).content,trip.content);
});
test('failed, malformed, missing or mismatched receipts never count as saved',async()=>{
  for(const response of [new Response('unavailable',{status:503}),new Response('{}'),new Response('{"trip_id":"other"}')]) {
    await assert.rejects(savePlannerTrip('trip-1',trip,async()=>response));
  }
});
