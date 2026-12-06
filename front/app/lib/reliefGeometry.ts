export type XY = {
    x: number;
    y: number;
};
export function coneCorners(anchor: XY, rect: {
    left: number;
    right: number;
    top: number;
    bottom: number;
}): [
    XY,
    XY
] | null {
    const { left: l, right: r, top: t, bottom: b } = rect;
    if (anchor.x >= l && anchor.x <= r && anchor.y >= t && anchor.y <= b)
        return null;
    if (anchor.y < t)
        return anchor.x < l ? [{ x: r - 14, y: t + 2 }, { x: l + 2, y: b - 14 }] : anchor.x > r ? [{ x: l + 14, y: t + 2 }, { x: r - 2, y: b - 14 }] : [{ x: l + 14, y: t + 2 }, { x: r - 14, y: t + 2 }];
    if (anchor.y > b)
        return anchor.x < l ? [{ x: l + 2, y: t + 14 }, { x: r - 14, y: b - 2 }] : anchor.x > r ? [{ x: r - 2, y: t + 14 }, { x: l + 14, y: b - 2 }] : [{ x: l + 14, y: b - 2 }, { x: r - 14, y: b - 2 }];
    return anchor.x < l ? [{ x: l + 2, y: t + 14 }, { x: l + 2, y: b - 14 }] : [{ x: r - 2, y: t + 14 }, { x: r - 2, y: b - 14 }];
}
export function projectStops(points: {
    lnglat: [
        number,
        number
    ];
    name: string;
}[]) {
    if (!points.length)
        return [];
    const origin = points[0].lnglat[0];
    const xy = points.map(p => ({ x: origin + ((p.lnglat[0] - origin + 540) % 360 - 180), y: Math.log(Math.tan(Math.PI / 4 + Math.max(-85, Math.min(85, p.lnglat[1])) * Math.PI / 360)) * 180 / Math.PI }));
    const xs = xy.map(p => p.x), ys = xy.map(p => p.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const scale = Math.min(330 / Math.max(maxX - minX, .001), 200 / Math.max(maxY - minY, .001));
    const occupied: {
        x: number;
        y: number;
        w: number;
        h: number;
    }[] = [];
    return xy.map((p, i) => {
        const x = 230 + (p.x - (minX + maxX) / 2) * scale, y = 165 - (p.y - (minY + maxY) / 2) * scale;
        const w = Math.min(160, points[i].name.length * 11 + 28), h = 18;
        const candidates = [{ x: x + 12, y: y - 9 }, { x: x - w - 12, y: y - 9 }, { x: x - w / 2, y: y - 29 }, { x: x - w / 2, y: y + 13 }];
        const label = candidates.find(a => a.x >= 8 && a.x + w <= 452 && a.y >= 42 && a.y + h <= 296 && !occupied.some(b => a.x < b.x + b.w && a.x + w > b.x && a.y < b.y + b.h && a.y + h > b.y));
        if (label)
            occupied.push({ ...label, w, h });
        return { x, y, label };
    });
}
