"""Apply a single, typed change to an existing itinerary without regenerating other days."""
from __future__ import annotations

import hashlib
import json
import re

from .budget_planner import budget_report
from .journey_continuity import _groups, _leg, _lookups, _point, _schedule, _visit, preferences
from .journey_wishes import as_stop, dist, kind, name, number, options
from .plan_quality import parse_clock


class NoChange(ValueError):
    """Only a user-facing explanation should be sent on failure."""


def _stay_area(candidate, anchor, following):
    if candidate.get("repeat_stay"):
        return "续住"
    if not _point(anchor) or not _point(following):
        return ""
    tonight, morning = dist(anchor, candidate), dist(candidate, following)
    if max(tonight, morning) <= 3:
        return "两站都近"
    if min(tonight, morning) <= 8 and max(tonight, morning) >= 2 * min(tonight, morning):
        return "今晚末站附近" if tonight < morning else "明早首站附近"
    if tonight + morning <= dist(anchor, following) * 1.25:
        return "两站之间"
    return ""


async def replacement_choices(target, search, route, city, toolbox, *, shorter=False, anchor=None, following=None, excluded=()):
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
    if category == "hotel" and not search and point and _point(following) and hasattr(toolbox, "get_nearby_pois"):
        end = _point(following)
        for key, center in (("morning", end), ("midway", [(x+y)/2 for x, y in zip(point, end)])):
            calls[key] = toolbox.get_nearby_pois(list(center), keywords=keywords[category],
                                                radius_km=8, limit=8, play_worthy=False)
    data = await _lookups(calls, 7)
    used = {name(n) for n in route} | set(excluded)

    def distance(n):
        return dist(anchor or target, n) + (dist(n, following) if following and _point(following) else 0)

    choices = []
    for rows in data.values():
        for n in rows or []:
            if not isinstance(n, dict) or not _point(n) or not name(n) or kind(n) != category:
                continue
            if (name(n) in used and category != "hotel") or (search and search not in name(n)):
                continue
            if category == "hotel" and (name(n) in excluded or _identity(n) == _identity(target)):
                continue
            if re.search("停车场|售票处|公交站|卫生间|出入口|便利店|售楼处|暂停开放|暂停营业|已关闭|停止营业|歇业|永久关闭|暂不开放",
                         name(n) + str(n.get("open_time") or "")):
                continue
            if category == "visit" and re.search("商店|商行|商铺|购物服务|售卖|纪念品店|专卖店|文创店|礼品店|餐饮服务", name(n)+str(n.get("type") or "")):
                continue
            if category == "visit" and not re.search("景|公园|风光|博物|寺|文化|古|游览|场馆|展览|胜地|景观|attraction|scenic|visit|旅游",
                                                      str(n.get("type", "")) + str(n.get("category", "")) + name(n)):
                continue
            if category != "hotel" and point and dist(anchor or target, n) > (50 if search else 8):
                continue
            if shorter and distance(n) >= distance(target):
                continue
            choices.append(n)
    if category == "hotel":
        prior = next((n for n in route if n.get("day") == target.get("day", 1)-1 and kind(n) == "hotel"), None)
        if prior and _point(prior) and _identity(prior) != _identity(target) and (not search or search in name(prior)):
            choices.append(dict(prior, repeat_stay=True))
    if not choices:
        raise NoChange("没找到符合条件的同类地点，已保留原行程。可以输入完整名称再试。")
    ordered = sorted(choices, key=lambda n: (name(n) != search, not n.get("repeat_stay"), distance(n), name(n)))
    unique = {}
    for n in ordered:
        unique.setdefault((name(n), _point(n)), n)
    options = list(unique.values())
    if category == "hotel" and not search:
        # Preserve a range of locations before spending the routing budget on three trials.
        areas = {}
        for candidate in options:
            area = _stay_area(candidate, anchor, following)
            if area:
                areas.setdefault(area, candidate)
        return [*areas.values(), *(n for n in options if n not in areas.values())]
    return options


def _replaced(target, chosen):
    result = as_stop(chosen, target["day"], kind(target))
    for field in ("time", "requested_order", "earliest_start", "departure_override", "free_minutes", "nightly_allowance", "rooms"):
        if target.get(field):
            result[field] = target[field]
    return result


def _identity(node):
    return [name(node), list(_point(node) or ())]


def _day_origin(route, today, day):
    """Use the same start for discovery, travel comparison and confirmation."""
    if day > 1:
        return next((n for n in reversed(route) if n.get("day") == day - 1), None)
    leg = today[0].get("arrival_leg")
    if isinstance(leg, dict):
        origin = {"name": leg.get("origin"), "lnglat": leg.get("origin_point")}
        if _point(origin):
            return origin
    return None


def _revision(rows):
    fields = ("time", "transport", "arrival_leg", "arrival_buffer", "appointment", "booked", "free_minutes", "return_leg")
    data = [(_identity(n), [n.get(f) for f in fields]) for n in rows]
    return hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()[:24]


async def edit_journey(prefs, days, city, toolbox, *, candidate=None, known_routes=None):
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
    settings["homebound"] = route[0].get("trip_return") or settings["homebound"]
    changes = {"day": day, "index": max(index, 0), "action": action}
    if action == "restore":
        return {"route": route, "continuity": {**settings, "days": days}, "edit": dict(changes, message="已撤销上次调整"),
                "budget_report": budget_report({"budget": settings["budget"]}, {"route": route})}
    original = list(today)
    if action in ("delay", "skip"):
        if not 0 <= index < len(today) or name(today[index]) != edit.get("name"):
            raise NoChange("站点已变化，请重新选择。")
        target = today[index]
        if kind(target) == "hotel" or target.get("booked") or target.get("appointment") is not None:
            raise NoChange("这站已预订或有预约，请先核实时间。")
        if action == "skip":
            if target.get("requested_order") or len([n for n in today if kind(n) != "hotel"]) < 2:
                raise NoChange("需要保留指定顺序及当天至少一站，请选择其他地点。")
            today.pop(index)
            changes["index"] = min(index, len(today) - 1)
            message = "已跳过" + name(target)
        else:
            minutes = number(edit.get("minutes"))
            if not 1 <= minutes <= 360 or parse_clock(target.get("time")) is None:
                raise NoChange("请确认原到达时间，并填写 1 至 360 分钟。")
            message = f"从{name(target)}起晚到 {minutes} 分钟，之前的停留已保留"
        settings["delay"] = {"index": index, "minutes": minutes if action == "delay" else 0,
                             "arrival": original[0].get("arrival_leg")}
    elif action == "wake":
        wake = str(edit.get("wake", ""))
        if not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", wake):
            raise NoChange("请先设置起床时间。")
        departure = parse_clock(wake) + number(options(prefs).get("prepMinutes"), 30, 180)
        if departure >= 1440:
            raise NoChange("准备好就已经是第二天，请改早一点。")
        today[0]["earliest_start"] = departure
        today[0]["departure_override"] = departure
        settings["departures"][str(day)] = departure
        settings["retime"] = day
        message = "已按新的起床时间调整当天安排"
    elif action in ("swap", "shorter", "booked", "stay"):
        if action == "stay":
            if day >= days or index != len(today)-1 or name(today[index]) != edit.get("name") or any(kind(n) == "hotel" for n in today):
                raise NoChange("住宿状态已变化，请重新查看。")
            index += 1
            changes["index"] = index
            today.append({"day": day, "name": "", "is_hotel": True, "category": "hotel"})
        if index < 0 or index >= len(today) or (action != "stay" and name(today[index]) != edit.get("name")):
            raise NoChange("该地点已变化，请重新选择。")
        target = today[index]
        if target.get("appointment") is not None:
            raise NoChange("这站有固定预约，请保留原地点。")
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
            anchor = today[index-1] if index else _day_origin(route, today, day)
            if action == "shorter" and not anchor:
                raise NoChange("需要前一站的位置才能比较路程。请选择其他站点。")
            previous = [s for s in target.get("replaced", []) if isinstance(s, str)][-10:]
            following = today[index+1] if index+1 < len(today) else next((n for n in route if n["day"] == day+1), None)
            if candidate is None:
                choices = await replacement_choices(
                    target, str(edit.get("search") or "").strip()[:80], route, city, toolbox,
                    shorter=action == "shorter", anchor=anchor, following=following, excluded=previous)
                if edit.get("choice"):
                    choices = [n for n in choices if _identity(n) == edit["choice"]]
                if not choices:
                    raise NoChange("该地点的信息已变化，请重新比较。")
                candidate = choices[0]
            new = _replaced(target, candidate)
            new["replaced"] = previous + [name(target)]
            message = ("已添加住宿" if action == "stay" else "已换成") + name(new)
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
    # The completed prefix was verified on the original trip. Preserve its check-in margin.
    if action in ("delay", "skip"):
        for before, row in zip(original[:index], stops[day]):
            if "arrival_buffer" in before:
                row["arrival_buffer"] = before["arrival_buffer"]
    previous = next((n for n in reversed(route) if n["day"] == day - 1), None)
    last_day = day + 1 if day < days and _identity(original[-1]) != _identity(today[-1]) else day
    if not stops.get(last_day):
        last_day = day
    if not stops.get(day):
        raise NoChange("这一天缺少游玩地点，已保留原方案。")
    settings["stay"]["habit"] = ""
    settings["start_date"] = route[0].get("trip_start") or settings["start_date"]
    settings["own_stay"] = route[0].get("self_stay", settings["own_stay"])
    if day == 1:
        leg = route[0].get("arrival_leg") or {}
        if leg.get("origin"):
            settings["origin"] = leg["origin"]
            settings["origin_stop"] = {"name": leg["origin"], "lnglat": leg.get("origin_point")}
    pairs = set()
    home = settings["homebound"]
    if last_day == days and _point(home):
        for row in stops[days][-5:]:
            if _point(row):
                pairs.add((_point(row), _point(home)))
    for d in range(day, last_day + 1):
        rows = stops[d] + hotels[d]
        origin = (previous or settings.get("origin_stop")) if d == day else today[-1]
        for a, b in zip([origin, *rows], rows):
            if _point(a) and _point(b):
                pairs.add((_point(a), _point(b)))
    routes = known_routes or {}
    if known_routes is None and hasattr(toolbox, "get_travel_options"):
        routes = await _lookups({
            (a, b): toolbox.get_travel_options(f"{a[0]},{a[1]}", f"{b[0]},{b[1]}", city)
            for a, b in sorted(pairs)[:24]
        }, 5)
    result = {}
    _schedule(result, days, settings, stops, hotels, [], routes, 3 if settings["modes"] == ["walk"] else 10,
              start_day=day, end_day=last_day, previous=previous, preserve=True)
    affected = result["route"]
    if any((n.get("return_leg") or {}).get("conflict") for n in affected):
        raise NoChange("调整后可能赶不上返程，请缩短游览时间或改签。")
    if any(kind(n) == "hotel" and "待确认" in str(n.get("time")) for n in affected):
        raise NoChange("无法确认当晚可以入住，请换一个更近的住处。")
    # A later check-in can cross the rest window even when the hotel itself is unchanged.
    # The following day was not part of this trial, so never silently shift its departure.
    following_day = next((n for n in route if n["day"] == last_day + 1), None)
    if following_day and affected:
        end = affected[-1]
        start, span, _ = _visit(end)
        finish = start if kind(end) == "hotel" else start + span + number(end.get("free_minutes"))
        depart = parse_clock((following_day.get("arrival_leg") or {}).get("depart"))
        if depart is not None and finish + 10 * 60 > 1440 + depart:
            raise NoChange(f"调整后到第 {last_day+1} 天出发前不足 10 小时。请先推迟次日出发，或缩短今晚的安排。")
    for n in affected:
        if n.get("appointment") is not None and n.get("arrival_buffer", 0) < 0:
            raise NoChange(f"赶不上{n['name']}的预约，请提前出发或选更近的地方。")
    if any(n.get("appointment") is not None and not any(
            item.get("appointment") == n["appointment"] and name(item) == name(n) for item in affected
    ) for n in merged if day <= n["day"] <= last_day):
        raise NoChange("调整后无法按时到达预约地点，已保留原行程。请提前出发或选择更近的地点。")
    expected = sorted(name(n) for n in merged if day <= n["day"] <= last_day)
    if (sorted(name(n) for n in affected) != expected or
            any("待调整" in str(n.get("time")) for n in affected)):
        raise NoChange("这次调整会错过开放时间或挤掉其他站点，已保留原行程。请尝试更近的地点。")
    if edit.get("revision") and edit["revision"] != _revision(affected):
        raise NoChange("路程或时间已变化，请重新试排后确认。")
    changes["revision"] = _revision(affected)
    result["route"] = [n for n in route if n["day"] < day] + affected + [n for n in route if n["day"] > last_day]
    # Trip-wide values live on the first row even when that very stop changes.
    for field in ("trip_budget", "trip_start", "trip_travelers", "stay_reserve", "self_stay", "trip_return"):
        if field in route[0]:
            result["route"][0][field] = route[0][field]
    if action == "break" and index == len(today)-1:
        affected[index]["schedule_note"] = "结束后留出一小时自由活动。"
    result["edit"] = dict(changes, message=message)
    result["budget_report"] = budget_report({"budget": settings["budget"]}, result)
    return result


async def preview_journey(prefs, days, city, toolbox):
    """Private trial. Never emit final_route or mutate the original itinerary."""
    edit = options(prefs).get("edit")
    if not isinstance(edit, dict) or edit.get("action") not in ("swap", "shorter", "wake", "delay", "skip", "stay"):
        raise NoChange("请重新选择要调整的地点。")
    route = prefs.get("current_existing_route")
    if not isinstance(route, list) or not 1 <= len(route) <= 500 or not all(isinstance(n, dict) for n in route):
        raise NoChange("请先打开一份行程。")
    day, index = edit.get("day"), edit.get("index")
    if type(day) is not int or not 1 <= day <= days:
        raise NoChange("请重新选择日期。")
    today = [n for n in route if n.get("day", 1) == day]
    if type(index) is not int or not 0 <= index < len(today):
        raise NoChange("请重新选择要调整的站点。")
    target = today[index]
    timing = edit["action"] in ("wake", "delay", "skip")
    adding = edit["action"] == "stay"
    if not timing and not adding and (target.get("booked") or target.get("appointment") is not None or name(target) != edit.get("name")):
        raise NoChange("地点已变化、已预订或有预约，不能直接替换。")
    yesterday = _day_origin(route, today, day)
    tomorrow = [n for n in route if n.get("day") == day + 1]
    before = today[index-1] if index else yesterday
    if adding:
        if day >= days or index != len(today)-1 or any(kind(n) == "hotel" for n in today):
            raise NoChange("这晚已有住处或已到返程日。")
        before = target
        target = {"day": day, "name": "", "is_hotel": True, "category": "hotel"}
    after = today[index+1] if index+1 < len(today) else next(iter(tomorrow), None)
    if timing:
        candidates = [target]
    else:
        choices = await replacement_choices(
            target, str(edit.get("search") or "").strip()[:80], route, city, toolbox,
            shorter=edit["action"] == "shorter", anchor=before, following=after,
            excluded=[s for s in target.get("replaced", []) if isinstance(s, str)][-10:])
        candidates = choices[:3]

    # Use exactly the same road responses for all candidates, including the current route.
    home = route[0].get("trip_return")
    chain = [yesterday, *today, *(tomorrow if index == len(today)-1 else [])]
    pairs = [(a, b) for n in candidates for a, b in ((before, n), (n, after))]
    if edit["action"] == "skip":
        pairs.append((before, after))
    if _point(home) and (day == days or day + 1 == days and index == len(today)-1):
        pairs.extend((n, home) for n in [*chain, *candidates] if n)
    pairs.extend(zip(chain, chain[1:]))
    wanted = dict.fromkeys((_point(a), _point(b)) for a, b in pairs if _point(a) and _point(b))
    routes = {}
    if hasattr(toolbox, "get_travel_options"):
        routes = await _lookups({
            (a, b): toolbox.get_travel_options(f"{a[0]},{a[1]}", f"{b[0]},{b[1]}", city)
            for a, b in list(wanted)[:24]
        }, 5)
    settings = preferences(prefs)

    def legs(n):
        return [_leg(a, b, settings["modes"], routes, settings["intercity"])
                for a, b in ((before, n), (n, after)) if a and b]

    def total(parts):
        return sum(part["minutes"] for part in parts) if parts and all(part.get("minutes") for part in parts) else None

    current = None if adding else total(legs(target))
    options_out = []
    for n in candidates:
        parts = legs(n)
        duration = total(parts)
        result = {"name": name(n), "address": n.get("address") or "", "hours": n.get("open_time") or "",
                  "repeat": bool(n.get("repeat_stay")),
                  "duration": duration, "legs": parts, "choice": None if timing else _identity(n)}
        if not timing and kind(target) == "hotel":
            result["area"] = _stay_area(n, before, after)
            if not before or not after:
                result["duration"] = None
        try:
            if edit["action"] == "shorter" and (current is None or duration is None or duration >= current):
                raise NoChange("前后路程合计没有缩短，建议保留原安排。")
            trial = await edit_journey(prefs, days, city, toolbox, candidate=n, known_routes=routes)
            result["revision"] = trial["edit"]["revision"]
            result["timeline"] = [
                {k: row.get(k) for k in ("day", "name", "time", "arrival_buffer", "arrival_leg", "schedule_note", "transport", "return_leg")}
                for row in trial["route"] if row["day"] == day or
                (index == len(today)-1 and tomorrow and row["day"] == day+1 and name(row) == name(tomorrow[0]))
            ]
        except NoChange as exc:
            result["problem"] = str(exc)
        options_out.append(result)
    options_out.sort(key=lambda r: ("problem" in r, r["duration"] or float("inf")))
    return {"current": current, "choices": options_out}
