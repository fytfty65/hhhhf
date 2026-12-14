"""Apply a single, typed change to an existing itinerary without regenerating other days."""
from __future__ import annotations

import re

from .budget_planner import budget_report
from .journey_continuity import _groups, _lookups, _point, _schedule, preferences
from .journey_wishes import as_stop, dist, kind, name, number, options
from .plan_quality import parse_clock


class NoChange(ValueError):
    """Only a user-facing explanation should be sent on failure."""


async def replacement(target, search, route, city, toolbox, *, shorter=False, anchor=None, excluded=()):
    category = kind(target)
    keywords = {"hotel": "酒店|客栈|民宿", "food": "当地菜|餐馆|饭店", "visit": "风景名胜|景区|博物馆|公园"}
    point = _point(anchor or target)
    calls = {}
    if point and hasattr(toolbox, "get_nearby_pois"):
        calls["near"] = toolbox.get_nearby_pois(list(point), keywords=search or keywords[category],
                                                 radius_km=8, limit=20, play_worthy=category == "visit")
    if (search or not point) and hasattr(toolbox, "get_dynamic_pois"):
        calls["named"] = toolbox.get_dynamic_pois(city, search or keywords[category], limit=12,
                                                  play_worthy=category == "visit")
    data = await _lookups(calls, 7)
    used = {name(n) for n in route} | set(excluded)
    choices = []
    for source, rows in data.items():
        for n in rows or []:
            if not isinstance(n, dict) or not _point(n) or not name(n) or kind(n) != category:
                continue
            if name(n) in used or search and search not in name(n):
                continue
            if re.search("停车场|售票处|公交站|卫生间|出入口|便利店|售楼处", name(n)):
                continue
            if category == "visit" and not re.search("景|公园|风光|博物|寺|文化|古|游览|场馆|展览|胜地|景观|attraction|scenic|visit|旅游",
                                                      str(n.get("type", "")) + str(n.get("category", "")) + name(n)):
                continue
            if point and dist(anchor or target, n) > (50 if search else 8):
                continue
            if shorter and dist(anchor, n) >= dist(anchor, target):
                continue
            choices.append(n)
    if not choices:
        raise NoChange("没找到符合条件的同类地点，已保留原行程。可以输入完整名称再试。")
    chosen = min(choices, key=lambda n: (name(n) != search, dist(anchor or target, n)))
    result = as_stop(chosen, target["day"], category)
    for field in ("time", "requested_order", "earliest_start", "free_minutes", "nightly_allowance", "rooms"):
        if target.get(field):
            result[field] = target[field]
    return result


async def edit_journey(prefs, days, city, toolbox):
    edit = options(prefs).get("edit")
    if not isinstance(edit, dict):
        raise NoChange("请重新选择要调整的地点。")
    day, index = number(edit.get("day")), number(edit.get("index"), -1)
    if not isinstance(edit.get("index"), int) or edit["index"] < 0:
        index = -1
    action = edit.get("action")
    raw = prefs.get("current_existing_route")
    if not isinstance(raw, list) or not raw or not 1 <= day <= days or len(raw) > 500:
        raise NoChange("行程已更新，请重新选择日期。")
    route = [dict(n, day=number(n.get("day"), 1), location=name(n)) for n in raw if isinstance(n, dict) and name(n)]
    today = [n for n in route if n["day"] == day]
    if not today or not route:
        raise NoChange("这天还没有行程，无法单独调整。")
    settings = preferences(prefs)
    changes = {"day": day, "index": max(index, 0), "action": action}
    if action == "restore":
        return {"route": route, "continuity": {**settings, "days": days}, "edit": dict(changes, message="已撤销上次调整"),
                "budget_report": budget_report({"budget": settings["budget"]}, {"route": route})}
    original = list(today)
    if action in ("swap", "shorter", "booked"):
        if index < 0 or index >= len(today) or name(today[index]) != edit.get("name"):
            raise NoChange("该地点已变化，请重新选择。")
        target = today[index]
        if target.get("booked") and action != "booked":
            raise NoChange("请先取消已订标记，再更换住处。")
        if action == "booked":
            if kind(target) != "hotel":
                raise NoChange("只能标记住宿。")
            new = dict(target, booked=not target.get("booked"))
            message = "已标记为你自己订好的住处" if new["booked"] else "已取消标记，不影响实际订单"
            new["stay_note"] = ("你已安排的住处 · 请核对地址" if new["booked"] else
                                "建议入住 · 房价和余房需向酒店确认，尚未预订")
            route = [new if item is target else item for item in route]
            return {"route": route, "continuity": {**settings, "days": days}, "edit": dict(changes, message=message),
                    "budget_report": budget_report({"budget": settings["budget"]}, {"route": route})}
        else:
            anchor = today[index-1] if index else next((n for n in reversed(route) if n["day"] == day-1), None)
            if action == "shorter" and not anchor:
                raise NoChange("需要前一站的位置才能比较路程。请选择其他站点。")
            previous = [s for s in target.get("replaced", []) if isinstance(s, str)][-10:]
            new = await replacement(target, str(edit.get("search") or "").strip()[:80], route, city, toolbox,
                                    shorter=action == "shorter", anchor=anchor if action == "shorter" else None,
                                    excluded=previous)
            new["replaced"] = previous + [name(target)]
            message = "已换成" + name(new)
        today[index] = new
    elif action == "later":
        original_start = parse_clock(today[0].get("arrival_leg", {}).get("depart")) if today[0].get("arrival_leg") else None
        original_start = original_start or parse_clock(today[0].get("time")) or 480
        today[0]["earliest_start"] = max(600, original_start + 60)
        message = "已推迟当天出发时间"
    elif action == "break":
        if index < 0 or index >= len(today) or kind(today[index]) == "hotel":
            raise NoChange("请先选中一个景点或餐厅。")
        today[index]["free_minutes"] = number(today[index].get("free_minutes")) + 60
        message = "已在这站后留出一小时自由活动"
    else:
        raise NoChange("暂不支持这种调整。")

    merged = [*today, *(n for n in route if n["day"] != day)]
    stops, hotels = _groups(merged, days)
    previous = next((n for n in reversed(route) if n["day"] == day - 1), None)
    last_day = day + 1 if day < days and name(original[-1]) != name(today[-1]) else day
    if not stops.get(last_day):
        last_day = day
    if not stops.get(day):
        raise NoChange("这一天缺少游玩地点，已保留原方案。")
    settings["stay"]["habit"] = ""
    settings["start_date"] = route[0].get("trip_start") or settings["start_date"]
    settings["own_stay"] = route[0].get("self_stay", settings["own_stay"])
    pairs = set()
    for d in range(day, last_day + 1):
        rows = stops[d] + hotels[d]
        origin = previous if d == day else today[-1]
        for a, b in zip([origin, *rows], rows):
            if _point(a) and _point(b):
                pairs.add((_point(a), _point(b)))
    routes = {}
    if hasattr(toolbox, "get_travel_options"):
        routes = await _lookups({
            (a, b): toolbox.get_travel_options(f"{a[0]},{a[1]}", f"{b[0]},{b[1]}", city)
            for a, b in sorted(pairs)[:24]
        }, 5)
    result = {}
    _schedule(result, days, settings, stops, hotels, [], routes, 3 if settings["modes"] == ["walk"] else 10,
              start_day=day, end_day=last_day, previous=previous, preserve=True)
    affected = result["route"]
    expected = sorted(name(n) for n in merged if day <= n["day"] <= last_day)
    if (sorted(name(n) for n in affected) != expected or
            any("待调整" in str(n.get("time")) for n in affected)):
        raise NoChange("这次调整会错过开放时间或挤掉其他站点，已保留原行程。请尝试更近的地点。")
    result["route"] = [n for n in route if n["day"] < day] + affected + [n for n in route if n["day"] > last_day]
    # Trip-wide values live on the first row even when that very stop changes.
    for field in ("trip_budget", "trip_start", "trip_travelers", "stay_reserve", "self_stay"):
        if field in route[0]:
            result["route"][0][field] = route[0][field]
    if action == "break" and index == len(today)-1:
        affected[index]["schedule_note"] = "结束后留出一小时自由活动。"
    result["edit"] = dict(changes, message=message)
    result["budget_report"] = budget_report({"budget": settings["budget"]}, result)
    return result
