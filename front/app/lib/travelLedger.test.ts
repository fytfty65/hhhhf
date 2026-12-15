import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reconcile} from './travelLedger.ts';
import type {JourneyStop} from '../components/JourneyPlanner';

test('payment replaces covered estimates across two nights once',()=>{
  const rows=[{day:1,name:'门票',cost:'80元/人',trip_travelers:2,stay_reserve:600,trip_budget:3000},
    {day:1,name:'餐厅',cost:'50–80元/人'}, {day:2,name:'旅馆',is_hotel:true,nightly_allowance:300},
    {day:3,name:'车费待查'}] as JourneyStop[];
  const before=reconcile(rows,[1,2,3]);
  const ledger={budget_cents:0,cny_cents:{hotel:56000,ticket:16000},expenses:[
    {id:'hotel',category:'住宿',currency:'CNY',amount_cents:56000,note:'',covers:'night:1,night:2'},
    {id:'ticket',category:'门票',currency:'CNY',amount_cents:16000,note:'',covers:before.lines[0].id}]};
  assert.deepEqual([before.low,before.high],[86000,92000]);
  const after=reconcile(rows,[1,2,3],ledger);
  assert.deepEqual([after.limit,after.paid,after.paid+after.low,after.paid+after.high,after.unknown],[300000,72000,82000,88000,1]);
  rows[0].time='11:00';
  assert.equal(reconcile(rows,[1,2,3],ledger).low,10000);
  rows[0].name='另一张票';
  assert.equal(reconcile(rows,[1,2,3],ledger).low,26000);
});
