import test from 'node:test';
import assert from 'node:assert/strict';
import { routeLineFeatures, clusterRoutePins, globeAltitude } from './globeSeason.ts';

test('visit-order lines preserve stop identity and do not bridge missing locations', () => {
  const lines = routeLineFeatures([{lnglat:[108,34]}, {lnglat:[NaN,34]}, {lnglat:[109,35]}, {lnglat:[110,36]}]);
  assert.equal(lines.length,1);
  assert.deepEqual(lines[0].properties,{from:2,to:3});
  assert.deepEqual(routeLineFeatures([]),[]);
  assert.deepEqual(routeLineFeatures([{lnglat:[108,34]}]),[]);
});
test('visit-order lines take the short path across the date line', () => {
  const [line] = routeLineFeatures([{lnglat:[179,20]}, {lnglat:[-179,21]}]);
  assert.equal(line.geometry.coordinates[1][0] - line.geometry.coordinates[0][0],2);
});
test('nearby map pins group without losing original indices and separate after zooming', () => {
  const points = [{x:100,y:100,index:0},{x:105,y:108,index:4},{x:160,y:100,index:7}];
  assert.deepEqual(clusterRoutePins(points),[[0,4],[7]]);
  assert.deepEqual(clusterRoutePins(points.map(p=>({...p,x:p.x*10,y:p.y*10}))),[[0],[4],[7]]);
  assert.deepEqual(clusterRoutePins([]),[]);
});
test('portrait globe camera steps back to keep the sphere inside the screen', () => {
  assert.ok(globeAltitude(390,844) > globeAltitude(1440,900));
  assert.ok(globeAltitude(390,1000) > globeAltitude(390,700));
});
