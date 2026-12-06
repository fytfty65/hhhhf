import test from 'node:test';
import assert from 'node:assert/strict';
import { plannerCost, plannerPhoto } from './journeyPlanner.ts';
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
