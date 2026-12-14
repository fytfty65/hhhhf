import test from 'node:test';
import assert from 'node:assert/strict';
import type { JourneyStop } from '../components/JourneyPlanner';
import { journeyMoney, shownPrice, swapLabel, offlineText, reviewDay, tripChecklist } from './journeyTools.ts';

function stop(name:string, fields:Partial<JourneyStop>={}):JourneyStop{
  return {day:1, name, color:'', desc:'', lnglat:[103.6,31.01], ...fields};
}

test('separate overnight allowance from listed prices, unknowns, and free stops',()=>{
  const hotel=stop('山间民宿',{is_hotel:true, cost:'999',nightly_allowance:300});
  const stops=[stop('文庙',{cost:'0',trip_budget:2000,stay_reserve:300}),
    stop('景区',{cost:'约 ¥80'}), stop('餐馆',{cost:'暂无供应商数据'}), hotel];
  assert.equal(shownPrice(stops[0]),'免费');
  assert.equal(shownPrice(hotel),'每间预留 ¥300');
  assert.deepEqual(journeyMoney(stops),{budget:2000,reserve:300,subtotal:80,priced:2,pending:1});
  assert.equal(shownPrice({...hotel,nightly_allowance:undefined}),'');
});

test('replacement prompts identify restaurants, visits and lodging',()=>{
  assert.equal(swapLabel(stop('公园')),'换景点');
  assert.equal(swapLabel(stop('老字号',{category:'dining'})),'换餐厅');
  assert.equal(swapLabel(stop('山居',{is_hotel:true})),'换住宿');
});

test('offline copy preserves times, lodging gaps, reminders and checkmarks',()=>{
  const stops=[stop('都江堰景区',{time:'Day 1 | 10:00 - 12:00 游览'}),
    stop('山间公园',{day:2,arrival_leg:{origin:'都江堰景区',from_hotel:false,depart:'10:00',arrive:'15:00',minutes:300,source:'connection',label:'接驳待确认'}})];
  const checks=tripChecklist('成都',[1,2],stops,'winter');
  assert.deepEqual(reviewDay([stops[0]],true),['补充住处']);
  assert.deepEqual(reviewDay(stops.slice(1),false),['确认接驳','长途在路上']);
  const text=offlineText('成都',[1,2],stops,checks,[checks[0]]);
  for(const item of ['10:00–12:00','住处待确认','10:00 从都江堰景区出发','预计抵达 15:00','[完成]','保暖'])assert.ok(text.includes(item),item);
});
