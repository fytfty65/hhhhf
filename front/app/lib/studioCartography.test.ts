import test from 'node:test';
import assert from 'node:assert/strict';
import { gcjToWgs, wgsToGcj, inspirationOutline, roundedOutline, seasonForDeparture, mapScale } from './studioCartography.ts';
import type { StudioPin } from './planningStudio.ts';

test('display coordinates round-trip across mainland cities without changing stored coordinates', () => {
  for (const point of [[104.0526,30.6704],[116.397,39.9181],[106.5826,29.5657]] as [number,number][]) {
    const original = [...point], wgs = gcjToWgs(point), restored = wgsToGcj(wgs);
    assert.ok(Math.hypot(restored[0]-point[0],restored[1]-point[1]) < 1e-7);
    assert.deepEqual(point, original);
    assert.notDeepEqual(point, wgs);
  }
  assert.deepEqual(gcjToWgs([-73.98,40.76]),[-73.98,40.76]);
});
test('inspiration geometry stays geographic, bounded and deterministic', () => {
  const pin:StudioPin={name:'园林',lnglat:[104.03,30.66],style:'自然风光',note:'园林漫游'};
  const polygon=inspirationOutline(pin,[pin]);
  assert.ok(polygon.length>=3);
  assert.deepEqual(polygon,inspirationOutline(pin,[pin]));
  for(const p of polygon)assert.ok(Math.hypot((p[0]-104.03)*.86,p[1]-30.66)<.018);
  const supplied:StudioPin={...pin,outline:[[104,30],[104.01,30],[104.01,30.01]]};
  assert.deepEqual(inspirationOutline(supplied,[]),supplied.outline);
  assert.equal(roundedOutline([]),'');
  assert.ok(roundedOutline([{x:0,y:0},{x:10,y:0},{x:10,y:10}]).endsWith(' Z'));
});
test('suggested catchments remain on their own side of neighbouring stops',()=>{
  const a:StudioPin={name:'甲',lnglat:[104,30],style:'寻味探索',note:''};
  const b:StudioPin={name:'乙',lnglat:[104.01,30],style:'寻味探索',note:''};
  assert.ok(inspirationOutline(a,[a,b]).every(p=>p[0]<104.005));
  assert.ok(inspirationOutline(b,[a,b]).every(p=>p[0]>104.005));
});
test('departure months switch seasons including the year boundary',()=>{
  assert.equal(seasonForDeparture('2027-01-12'),'winter');
  assert.equal(seasonForDeparture('2027-03-01'),'spring');
  assert.equal(seasonForDeparture('2027-08-31'),'summer');
  assert.equal(seasonForDeparture('2027-11-30'),'autumn');
  assert.equal(seasonForDeparture('2027-12-01'),'winter');
  assert.equal(seasonForDeparture(''),null);
});
test('map scale stays inside its allotted width across street and city zooms',()=>{
  for(const mpp of [.4,1.2,7,15,80,1000]){
    const scale=mapScale(mpp);
    assert.ok(scale.width>0&&scale.width<=110);
    assert.match(scale.label,/\d+(\.\d+)? (m|km)$/);
  }
});
