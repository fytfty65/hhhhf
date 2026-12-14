import test from 'node:test';
import assert from 'node:assert/strict';
import {studioPreferences, studioTransport, buildStudioIntent,comfortRing,studioPins, type StudioDraft} from './planningStudio.ts';
const draft:StudioDraft={city:'成都',days:4,date:'2026-12-20',travelers:2,party:'朋友',transport:'walk',styles:['寻味探索','人文古迹'],weights:{寻味探索:3,人文古迹:1},pins:['奎星楼街']};
test('planning intent retains every chosen constraint without changing backend mode semantics',()=>{
  const text=buildStudioIntent(draft,'不能吃辣');
  for(const field of ['成都','4天','2人','2026-12-20','徒步 / 慢行','3公里','寻味探索 75%','人文古迹 25%','奎星楼街','不能吃辣'])assert.ok(text.includes(field),field);
  assert.ok(!buildStudioIntent({...draft,pins:[],date:''},'').includes('想去的地方'));
});
test('comfort ring closes and uses geographic distance independent of zoom',()=>{
  const points=comfortRing([104,30],12);
  assert.equal(points.length,97);
  assert.ok(Math.abs(points[0][1]-30-12/6371*180/Math.PI)<.00001);
  assert.ok(Math.abs(points[0][0]-points[96][0])<.000001);
  assert.ok(Math.abs(points[0][1]-points[96][1])<.000001);
});
test('unknown cities never receive Chengdu pins, and curated city pins remain local',()=>{
  assert.deepEqual(studioPins('未知城市'),[]);
  assert.ok(studioPins('成都').every(p=>p.lnglat[0]>104&&p.lnglat[0]<104.2));
  assert.ok(studioPins('西安').every(p=>!p.name.includes('华山')));
});

test('multiple modes, old drafts and explicit dates reach the planner', () => {
  assert.deepEqual(studioTransport(draft.transport).modes, ['walk']);
  assert.deepEqual(studioTransport([]).modes, ['transit']);
  const mixed: StudioDraft = { ...draft, transport: ['walk', 'taxi', 'walk'], days: 14 };
  assert.deepEqual(studioPreferences(mixed), { transport_modes: ['walk','taxi'], start_date: draft.date, trip_days: 14, journey_options:{travelers:2} });
  const prompt = buildStudioIntent(mixed, '四川自然景观');
  for (const word of ['徒步 / 慢行', '打车 / 网约', '20公里', '每晚', '转场时间']) assert.ok(prompt.includes(word));
});
