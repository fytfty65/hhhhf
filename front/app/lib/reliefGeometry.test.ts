import test from 'node:test';
import assert from 'node:assert/strict';
import { coneCorners, projectStops } from './reliefGeometry.ts';
test('cone hides when anchor enters card and attaches to facing edge', () => {
    const rect = { left: 100, right: 300, top: 100, bottom: 250 };
    assert.equal(coneCorners({ x: 150, y: 150 }, rect), null);
    assert.deepEqual(coneCorners({ x: 150, y: 20 }, rect), [{ x: 114, y: 102 }, { x: 286, y: 102 }]);
    assert.deepEqual(coneCorners({ x: 400, y: 150 }, rect), [{ x: 298, y: 114 }, { x: 298, y: 236 }]);
});
test('projection handles a single stop, duplicates, poles and dateline', () => {
    const p = projectStops([{ name: 'A', lnglat: [179, 0] }, { name: 'B', lnglat: [-179, 0] }, { name: 'C', lnglat: [179, 1] }]);
    assert.ok(p[1].x > p[0].x);
    assert.ok(p[2].y < p[0].y);
    for (const xy of projectStops([{ name: 'pole', lnglat: [0, 90] }, { name: 'same', lnglat: [0, 90] }])) {
        assert.ok(Number.isFinite(xy.x) && Number.isFinite(xy.y));
    }
    assert.deepEqual(projectStops([]), []);
    assert.equal(projectStops([{ name: 'solo', lnglat: [108, 34] }])[0].x, 230);
});
test('label rectangles stay within map and do not overlap', () => {
    const points = Array.from({ length: 20 }, (_, i) => ({ name: `地点${i}`, lnglat: [108 + i * .00001, 34] as [
            number,
            number
        ] }));
    const labels = projectStops(points).flatMap((p, i) => p.label ? [{ ...p.label, w: Math.min(160, points[i].name.length * 11 + 28) }] : []);
    for (const a of labels) {
        assert.ok(a.x >= 8 && a.x + a.w <= 452 && a.y >= 42 && a.y + 18 <= 296);
    }
    for (let i = 0; i < labels.length; i++)
        for (let j = i + 1; j < labels.length; j++) {
            const a = labels[i], b = labels[j];
            assert.ok(!(a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + 18 && a.y + 18 > b.y));
        }
});
