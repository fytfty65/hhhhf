import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boundaryLinePositions, chinaGlobeFeatures, chinaFillColor, type ChinaCollection, type ChinaFeature } from './chinaBoundaries.ts';
import { geoBounds, geoContains } from 'd3-geo';

const national = JSON.parse(readFileSync(new URL('../../public/globe/china-national.geo.json', import.meta.url), 'utf8')) as ChinaCollection;
const provinces = JSON.parse(readFileSync(new URL('../../public/globe/china-provinces.geo.json', import.meta.url), 'utf8')) as ChinaCollection;
test('bundled China source retains all administrative features and maritime geometry', () => {
  const codes = provinces.features.map(f => String(f.properties.adcode));
  assert.equal(codes.filter(c => c !== '100000_JD').length, 34);
  for (const code of ['710000','810000','820000','460000','100000_JD']) assert.ok(codes.includes(code));
  const geometry = national.features[0].geometry;
  assert.equal(geometry.type,'MultiPolygon');
  if (geometry.type !== 'MultiPolygon') throw new Error('Expected island geometry');
  assert.equal(geometry.coordinates.length, 277);
  const positions = geometry.coordinates.flat(2);
  assert.ok(Math.min(...positions.map(p=>p[0])) < 74);
  assert.ok(Math.max(...positions.map(p=>p[0])) > 135);
  assert.ok(Math.min(...positions.map(p=>p[1])) < 4);
  assert.ok(Math.max(...positions.map(p=>p[1])) > 53);
  assert.ok(boundaryLinePositions(national.features, (lat,lng)=>({x:lng,y:lat,z:0})).every(Number.isFinite));
});
test('separate islands are never connected and shared provincial edges are drawn once', () => {
  const feature = (coordinates:number[][][]):ChinaFeature => ({type:'Feature',properties:{adcode:1,name:'test'},geometry:{type:'Polygon',coordinates}});
  const mainland = feature([[[0,0],[1,0],[1,1],[0,0]]]);
  const island = feature([[[10,10],[11,10],[11,11],[10,10]]]);
  const positions = boundaryLinePositions([mainland,island,mainland],(lat,lng)=>({x:lng,y:lat,z:0}));
  assert.equal(positions.length, 6*6);
  for (let i=0;i<positions.length;i+=6) assert.ok(Math.abs(positions[i]-positions[i+3]) <= 1);
});
test('long border segments follow the sphere with intermediate vertices', () => {
  const shape:ChinaFeature = {type:'Feature',properties:{adcode:1,name:'test'},geometry:{type:'Polygon',coordinates:[[[0,0],[3,0],[0,0]]]}};
  const positions = boundaryLinePositions([shape],(lat,lng)=>({x:lng,y:lat,z:0}));
  assert.equal(positions.length,18);
  assert.equal(chinaFillColor('#3d776c',false),'rgba(61,119,108,0.13)');
});
test('China fills cover their interiors, not the rest of the globe, without changing source coordinates', () => {
  const before=JSON.stringify(provinces);
  const normalized=chinaGlobeFeatures(provinces.features);
  const collection={...provinces,features:normalized};
  const bounds=geoBounds(collection);
  assert.ok(bounds[0][0]>70 && bounds[1][0]<140);
  assert.ok(bounds[0][1]>0 && bounds[1][1]<60);
  assert.equal(geoContains(collection,[116.4,39.9]),true);
  assert.equal(geoContains(collection,[0,0]),false);
  assert.equal(geoContains(collection,[139.7,35.7]),false);
  assert.equal(JSON.stringify(provinces),before);
  const originalLines=boundaryLinePositions(provinces.features,(lat,lng)=>({x:lng,y:lat,z:0}));
  const normalizedLines=boundaryLinePositions(normalized,(lat,lng)=>({x:lng,y:lat,z:0}));
  assert.equal(normalizedLines.length,originalLines.length);
});
