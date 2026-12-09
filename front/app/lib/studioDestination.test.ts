import test from 'node:test';
import assert from 'node:assert/strict';
import { destinationPins, selectDestinationPins, validDestinationCoordinate, type StudioDestination } from './studioDestination.ts';
import { studioPins } from './planningStudio.ts';

test('generic destination results are validated, deduplicated and keep provider coordinates',()=>{
  const data:StudioDestination={available:true,query:'苏州',places:[
    {name:'园林',lnglat:[120.5,31.3],type:'公园'},
    {name:'园林',lnglat:[120.6,31.4],type:'公园'},
    {name:'无效',lnglat:[NaN,32]},
    {name:'零',lnglat:[0,0]},
    {name:'越界',lnglat:[181,32]},
    {name:'',lnglat:[120,32]},
  ]};
  const pins=destinationPins(data);
  assert.equal(pins.length,1);
  assert.deepEqual(pins[0].lnglat,[120.5,31.3]);
  assert.equal(pins[0].style,'自然风光');
  assert.equal(validDestinationCoordinate([1,2,3]),false);
  assert.equal(validDestinationCoordinate('120,31'),false);
  assert.deepEqual(destinationPins({available:true,query:'偏远地区'}),[]);
});
test('nearby places form a readable group while selected remote stops are retained',()=>{
  const all=studioPins('成都');
  const initial=selectDestinationPins(all,['寻味探索'],[]);
  assert.equal(initial.length,3);
  assert.equal(initial[0].name,'奎星楼街');
  assert.ok(initial.some(p=>p.name==='文殊院'));
  const selected=selectDestinationPins(all,['自然风光'],['玉林片区','奎星楼街']);
  assert.ok(selected.some(p=>p.name==='玉林片区'));
  assert.ok(selected.some(p=>p.name==='奎星楼街'));
  assert.equal(new Set(selected.map(p=>p.name)).size,selected.length);
  assert.deepEqual(selectDestinationPins([],[],[]),[]);
});
