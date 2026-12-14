import test from 'node:test';
import assert from 'node:assert/strict';
import { journeyDays, plannerCost, plannerPhoto, plannerTime, travelerName, legSummary } from './journeyPlanner.ts';
test('unknown costs are never displayed as zero or paid expenses', () => {
  for (const unknown of [undefined, null, '', '未知', '待确认', {}, NaN]) assert.equal(plannerCost(unknown), '费用待确认');
  assert.equal(plannerCost(0), '免费');
  assert.equal(plannerCost('120'), '约 ¥120');
  assert.equal(plannerCost('门票待确认'), '门票待确认');
});
test('images reject unsafe URLs', () => {
  assert.equal(plannerPhoto(['javascript:alert(1)', '//foreign/file', 'http://insecure/image']), undefined);
  assert.equal(plannerPhoto(['/hero/v5/spring.webp']), '/hero/v5/spring.webp');
});

test('long model text stays out of the time column and technical IDs stay out of names', () => {
  assert.equal(plannerTime('Day 3 | 8:30 - 10:30 (建议游玩 2 小时)'), '08:30–10:30');
  assert.equal(plannerTime('Day 11 | 21:30 入住'), '21:30');
  assert.equal(plannerTime('Day 3 | 时间待确认'), '时间待确认');
  assert.equal(travelerName('fb4e63f1-63ba-45cc-a3e9-917145ed9b72', '我'), '我');
  assert.equal(travelerName(' 小萌 '), '小萌');
  assert.match(legSummary({ origin: '住处', label: '自驾', from_hotel: true, depart:'08:00', arrive:'11:20', minutes:200, source:'estimate' }), /估算 · 3小时20分/);
});

test('a missing day never renumbers the rest of a trip', () => {
  assert.deepEqual(journeyDays([{day:1,trip_days:4},{day:3}]), [1,2,3,4]);
  assert.deepEqual(journeyDays([]), [1]);
});
