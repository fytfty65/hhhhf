"""Read-only destination discovery for the planning canvas; no LLM inventions."""
import asyncio
import math


def coordinate(value):
    try:
        parts = value.split(",") if isinstance(value, str) else value
        if len(parts) != 2:
            return None
        lng, lat = float(parts[0]), float(parts[1])
        if math.isfinite(lng) and math.isfinite(lat) and -180 <= lng <= 180 and -90 <= lat <= 90 and (lng or lat):
            return [lng, lat]
    except (TypeError, ValueError, IndexError, KeyError):
        pass
    return None


def distance_km(a, b):
    return math.hypot((a[0]-b[0])*math.cos(math.radians(a[1])), a[1]-b[1])*111.32


async def discover_destination(query, toolbox):
    query = str(query or "").strip()
    empty = {"available": False, "query": query, "places": [], "source": "amap"}
    if not query or len(query) > 80:
        return {**empty, "message": "请输入 1–80 字的城市、区县或具体地点"}
    if not toolbox.amap_key:
        return {**empty, "message": "地点检索服务尚未配置，暂时无法展开这处目的地"}
    try:
        geo = await asyncio.wait_for(toolbox.get_geocode(query), timeout=6)
        center = coordinate(geo.get("center"))
        if not center:
            return {**empty, "message": "没有定位到这个地点，请补充省市或完整名称"}
    except (asyncio.TimeoutError, OSError, ValueError):
        return {**empty, "message": "地点服务暂时没有响应，可以稍后重试"}
    label = " · ".join(dict.fromkeys(str(geo.get(k) or "") for k in ("province", "city", "district") if geo.get(k)))
    located = {"available": True, "query": query, "center": center, "resolvedLabel": label or query,
               "level": geo.get("level", ""), "places": [], "source": "amap"}
    try:
        # Point-level destinations use the actual coordinate, not the parent
        # city's centre. Sequential calls share the existing AMap rate gate.
        point_level = geo.get("level") not in ("省", "市", "区县", "县级市")
        if point_level:
            rows = await asyncio.wait_for(toolbox.get_nearby_pois(center, "公园|景点|博物馆|步行街", radius_km=5, limit=24, play_worthy=True), timeout=12)
            radius = 6
        else:
            scope = geo.get("adcode") or geo.get("district") or geo.get("city") or query
            rows = await asyncio.wait_for(toolbox.get_dynamic_pois(scope, "", types="110000|141200|060400", limit=30), timeout=12)
            radius = 65 if geo.get("level") in ("省", "市") else 35
        places, seen = [], set()
        for row in rows:
            name = str(row.get("name") or "").strip()
            point = coordinate(row.get("location") or row.get("lnglat"))
            if not name or name in seen or not point or distance_km(center, point) > radius:
                continue
            seen.add(name)
            places.append({"name": name, "lnglat": point, "type": str(row.get("type") or ""), "address": str(row.get("address") or "")})
        return {**located, "places": places, "message": "" if places else "已定位目的地，暂未取得附近可展示的地点；可以直接写下旅行心愿"}
    except (asyncio.TimeoutError, OSError, ValueError):
        return {**located, "message": "已定位目的地，附近地点暂时没有响应；可以稍后重试"}
