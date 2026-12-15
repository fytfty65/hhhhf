"""Finish each itinerary with overnight stays and a continuous, conservative clock.

Run AFTER the last route reorder. Only the primary itinerary issues network requests.
The same calculation applies to fallback routes, templates and alternatives.
"""
from __future__ import annotations

import asyncio
import math
import re
from collections import defaultdict
from collections.abc import Mapping

from .plan_quality import parse_clock, parse_open_window, opening_intervals
from .journey_wishes import arrange_orders, as_stop, dist, kind, matches, read_wishes, trip_date
from .route_composition import is_lodging_node
from .travel_feasibility import haversine_km, node_lnglat

MODES = {"walk": "步行", "transit": "公共交通", "drive": "自驾", "taxi": "打车"}
PROVIDER = {"walk": "walking", "transit": "transit", "drive": "driving", "taxi": "driving"}
CLOCK = re.compile(r"(?<!\d)(?:[01]?\d|2[0-3])[:：][0-5]\d")


def preferences(prefs):
    modes = prefs.get("transport_modes")
    modes = list(dict.fromkeys(m for m in modes if isinstance(m, str) and m in MODES)) if isinstance(modes, list) else []
    intent = str(prefs.get("intent") or "")
    own_stay = bool(re.search(
        r"(?:不用|不必|无需|不要|不需要|不)(?:帮我|给我)?(?:安排|推荐|订)?(?:酒店|住宿|住处)"
        r"|(?:住宿|酒店|住处)(?:我)?(?:自己安排|自行安排|自理|已订|已定)|(?:自己|自行)解决住宿|住自己家",
        intent,
    ))
    wishes = read_wishes(prefs)
    return {**wishes, "modes": modes, "own_stay": own_stay or wishes["stay"]["habit"] == "自行安排",
            "start_date": prefs.get("start_date") or ""}


def _name(node):
    return str(node.get("name") or node.get("location") or "").strip()


def _point(node):
    coords = node_lnglat(node)
    if coords and abs(coords[0]) <= 180 and abs(coords[1]) <= 90:
        return tuple(coords)
    return None


def _lodging(node):
    return (is_lodging_node(node) or "住宿" in str(node.get("type") or "")
            or node.get("category") in ("hotel", "lodging", "accommodation")
            or "住宿" in str(node.get("tags") or ""))


def _clock(minutes):
    return f"{minutes // 60:02}:{minutes % 60:02}"


def _leg(a, b, modes, routes, intercity=""):
    start, end = _point(a), _point(b)
    if not start or not end:
        return {"label": "位置待核实，需确认交通", "source": "unknown"}
    km = haversine_km(start, end)
    available = routes.get((start, end)) or {}
    candidates = []
    choices = modes or ["walk", "transit", "drive"]
    if km > 40 and intercity:
        choices = ["drive"] if intercity == "自驾" else []
    for mode in choices:
        if mode == "walk" and km > 3:
            continue
        if mode == "transit" and km > 40:
            continue
        info = available.get(PROVIDER[mode]) or {}
        try:
            real = float(info.get("duration_min") or 0)
        except (ValueError, TypeError, AttributeError):
            real = 0
        # Routing results are estimates too. In the absence of a route use a
        # detour factor, plus time for transfers / parking / hailing a car.
        measured = 0 < real < 60 * 96
        speed = {"walk": 4, "transit": 20, "drive": 42 if km > 40 else 26, "taxi": 26 if km <= 40 else 42}[mode]
        wait = {"walk": 0, "transit": 15, "drive": 15, "taxi": 10}[mode]
        minutes = (real if measured else km * 1.4 / speed * 60) + (0 if measured and mode == "transit" else wait)
        candidates.append((minutes, mode, measured))
    if candidates:
        minutes, mode, measured = min(candidates, key=lambda entry: entry[0])
        label = MODES[mode] if modes or mode != "drive" or intercity == "自驾" else "公路交通"
        source = "route" if measured else "estimate"
    else:
        # Don't silently turn a walking / transit preference into a car booking.
        minutes = 45 + km * 1.5 / 38 * 60
        label = "城际接驳待确认" if km > 40 else "超出步行范围，需接驳"
        if km > 40 and intercity:
            label = intercity + " · 班次与接驳待确认"
        source = "connection"
    minutes = max(5, 5 * math.ceil(minutes / 5)) + 15 * int(minutes // 120)
    return {"label": label, "mode": mode if candidates else "connection", "minutes": minutes,
            "source": source, "straight_km": round(km, 1)}


def _visit(node):
    times = CLOCK.findall(str(node.get("time") or ""))
    start = parse_clock(times[0]) if times else None
    span = (parse_clock(times[1]) - start) if len(times) > 1 else 0
    food = kind(node) == "food" or "餐" in str(node.get("time") or "")
    for key in ("visit_minutes", "dwell_minutes", "duration_minutes", "duration_min", "stay_minutes"):
        value = node.get(key)
        if isinstance(value, (int, float)) and 0 < value <= 1440:
            span = math.ceil(value)
            break
    return start or 0, span if span > 0 else (60 if food else 90), "用餐" if food else "游览"


def _lunch_on_arrival(items, previous, ready, modes, routes, intercity=""):
    # A morning transfer may move the first visit across lunch. Pull a nearby
    # lunch forward only when it can be reached and served around noon.
    if not previous or len(items) < 2:
        return items
    leg = _leg(previous, items[0], modes, routes, intercity)
    arrival = ready + (leg.get("minutes") or 0) + 15
    _, duration, kind = _visit(items[0])
    if kind == "用餐" or not 660 <= arrival <= 870 or arrival + duration < 825:
        return items
    for index, item in enumerate(items[1:], 1):
        start, span, action = _visit(item)
        if action != "用餐" or start >= 930 or not _nearest(items[0], [item], 12):
            continue
        transfer = _leg(previous, item, modes, routes, intercity)
        lunch = max(690, start, ready + (transfer.get("minutes") or 0) + 15)
        window = parse_open_window(item.get("open_time"))
        if lunch > 870 or (window and not window[0] <= lunch <= window[1] - span):
            continue
        return [item, *items[:index], *items[index + 1:]]
    return items


def _groups(route, days):
    stops, hotels = defaultdict(list), defaultdict(list)
    for raw in route:
        if not isinstance(raw, Mapping):
            continue
        try:
            day = int(raw.get("day") or 1)
        except (ValueError, TypeError):
            day = 1
        if not 1 <= day <= days:
            continue
        node = dict(raw, day=day)
        for key in ("arrival_leg", "arrival_buffer", "stay_note", "schedule_note", "wish_order", "day_path", "return_leg"):
            node.pop(key, None)
        (hotels if _lodging(node) else stops)[day].append(node)
    return stops, hotels


def _nearest(anchor, candidates, radius):
    point = _point(anchor)
    if not point:
        return None
    def distance(n):
        return haversine_km(point, _point(n)) if _point(n) else math.inf
    best = min(candidates, key=distance, default=None)
    return best if best and distance(best) <= radius else None


def _hotel_node(candidate, day, same_night):
    # Never copy a previous night's date-specific quote or raw provider payload.
    name = _name(candidate)
    fields = ("address", "id", "amap_url", "photos", "rating", "type", "region_city", "data_sources")
    node = dict(candidate) if same_night else {k: candidate[k] for k in fields if k in candidate}
    node.update(day=day, name=name, location=name, lnglat=list(_point(candidate)),
                category="hotel", is_hotel=True, tags=["住宿"])
    for key in ("transport", "travel_minutes", "transport_mode", "arrival_leg", "schedule_note", "stay_note"):
        node.pop(key, None)
    return node


async def _lookups(requests, timeout):
    """Keep completed requests when the shared deadline expires, and drain cancellations."""
    if not requests:
        return {}
    tasks = {key: asyncio.create_task(call) for key, call in requests.items()}
    try:
        done, _ = await asyncio.wait(tasks.values(), timeout=timeout)
        return {k: t.result() for k, t in tasks.items() if t in done and not t.cancelled() and t.exception() is None}
    finally:
        for t in tasks.values():
            if not t.done():
                t.cancel()
        await asyncio.gather(*tasks.values(), return_exceptions=True)


def _outgoing(node, leg):
    node["transport_mode"] = leg.get("mode", "unknown")
    duration = leg.get("minutes")
    if duration:
        node["travel_minutes"] = duration
        kind = "约" if leg["source"] == "route" else "估算"
        node["transport"] = f"{leg['label']} · {kind} {duration} 分钟"
    else:
        node.pop("travel_minutes", None)
        node["transport"] = leg["label"]


def _overnight(last, tomorrow, hotels, pool, previous, radius, settings):
    # Preserve a booked address, otherwise minimise detours across both days.
    stay = settings["stay"]
    if stay["address"] and stay["habit"] == "已订好":
        return next((n for n in pool if n.get("booked") and matches(stay["address"], n)), None)
    booked = next((n for n in hotels if n.get("booked")), None)
    if booked:
        return booked
    candidates = [*hotels, *pool]
    if previous and previous.get("is_hotel"):
        candidates.append(previous)
    def score(n):
        match = str(n.get("type", "")) + _name(n) + str(n.get("address", ""))
        bonus = 2 if n in hotels else 0
        if stay["kind"] and stay["kind"] in match:
            bonus += 2
        if stay["area"] and stay["area"] in match:
            bonus += 1
        if previous and _name(previous) == _name(n) and stay["habit"] != "随行程移动":
            bonus += 3 if stay["habit"] == "尽量连住" else 1
        if stay["habit"] == "已订好" and n.get("booked"):
            bonus += 50
        return dist(last, n) + (1.2 * dist(n, tomorrow) if _point(tomorrow) else 0) - bonus
    return min((n for n in candidates if dist(n, last) <= radius), key=score, default=None)


def _attach_day_path(stops, routes):
    """Only publish a path when all the actual legs match the chosen modes."""
    path = []
    for a, b in zip(stops, stops[1:]):
        provider = PROVIDER.get(a.get("transport_mode"))
        result = routes.get((_point(a), _point(b))) or {}
        segment = (result.get(provider) or {}).get("actual_path")
        if not isinstance(segment, list) or len(segment) < 2:
            return
        path.extend(segment)
    if path:
        stops[0]["day_path"] = path


def _home_leg(stop, settings, routes):
    home = settings.get("homebound")
    if not home:
        return None
    leg = _leg(stop, home, settings["modes"], routes, settings["intercity"])
    deadline = home["time"] - home["buffer"]
    latest = deadline - leg["minutes"] if leg.get("minutes") else None
    return dict(leg, station=home["station"], time=_clock(home["time"]), buffer=home["buffer"],
                latest=_clock(latest) if latest is not None and latest >= 0 else None,
                cutoff=latest)


def _schedule(plan, days, settings, stops, hotels, pool, routes, radius, *,
              start_day=1, end_day=None, previous=None, preserve=False):
    missing, output, gaps = [], [], []
    if start_day == 1 and settings.get("origin"):
        previous = settings.get("origin_stop") or {"name": settings["origin"]}
    ready = 480 if start_day > 1 or previous else 0
    if previous:
        clocks = CLOCK.findall(str(previous.get("time") or ""))
        if clocks:
            ready = max(ready, (parse_clock(clocks[-1]) or 0) - 840)
    modes = settings["modes"]
    for day in range(start_day, (end_day or days) + 1):
        items = stops[day]
        if not items:
            gaps.append(day)
            if day < days and not settings["own_stay"]:
                missing.append(day)
            previous, ready = None, 480
            continue
        date = trip_date(settings["start_date"], day)
        departures = settings["departures"]
        departure = departures.get(str(day), departures.get("0", 0))
        meeting = settings["appointments"].get(str(day))
        destination = settings["meetings"].get(str(day))
        appointment = next((n for n in items if n.get("appointment") is not None), None)
        if appointment is None and meeting is not None and destination:
            appointment = next((n for n in items if matches(destination, n)), None)
            if appointment:
                appointment["appointment"] = meeting
        if appointment is not None:
            meeting = appointment["appointment"]
        if preserve and items[0].get("departure_override") is not None:
            departure = int(items[0]["departure_override"])
        else:
            departure = max(departure, int(items[0].get("earliest_start") or 0))
        ready = max(ready, departure)
        requested = any(n.get("requested_order") for n in items)
        gap = items[0].get("wish_gap")
        if not requested and not preserve and appointment is None:
            items = _lunch_on_arrival(items, previous, ready, modes, routes, settings["intercity"])
        scheduled, deferred, unverified = [], [], []
        last_meal_end = None
        uncertain = False
        leg = None
        delay = settings.get("delay") if day == start_day else None
        for position, item in enumerate(items):
            planned, duration, action = _visit(item)
            if delay and position < delay["index"]:
                # These visits already happened. Keep their clocks and only recalculate the onward leg.
                scheduled.append(item)
                ready = planned + duration + int(item.get("free_minutes") or 0)
                if action == "用餐":
                    last_meal_end = ready
                continue
            if delay and position == delay["index"]:
                planned += delay["minutes"]
            if settings.get("retime") == day and action != "用餐":
                planned = 0
            if item.get("requested_order") and not preserve:
                planned = 0
            fixed = item.get("appointment")
            start = planned if fixed is None else fixed
            transfer = None
            earliest = ready
            if scheduled:
                transfer = _leg(scheduled[-1], item, modes, routes, settings["intercity"])
                earliest += transfer.get("minutes") or 0
            elif day > 1 or previous:
                # When a closed first stop is deferred the destination changes too.
                # Always recompute from last night's actual endpoint, not the skipped stop.
                incoming = _leg(previous, item, modes, routes, settings["intercity"])
                incoming.update(origin=_name(previous) if previous else "上一晚住处待确认",
                                origin_point=list(_point(previous)) if _point(previous) else None,
                                from_hotel=bool(previous and previous.get("is_hotel")))
                if incoming.get("minutes"):
                    depart = max(ready, start - incoming["minutes"] - (15 if fixed is None else 30))
                    arrival = depart + incoming["minutes"]
                    if depart < 720 and arrival > 870:
                        incoming["lunch_break"] = True
                        arrival += 45
                    incoming.update(depart=_clock(depart), arrive=_clock(arrival) if arrival < 1440 else None)
                    earliest = arrival + 15
                if not leg:
                    leg = incoming
            if fixed is not None:
                item["arrival_buffer"] = fixed - 15 - earliest
                if ((transfer and not transfer.get("minutes")) or
                        (not scheduled and (day > 1 or previous) and not incoming.get("minutes"))):
                    item.pop("arrival_buffer", None)
                    deferred.append(_name(item))
                    continue
            start = max(start or (departure or 510), earliest)
            if item.get("requested_order") and action == "用餐" and len(scheduled) > 0:
                start = max(690, start)
            if action == "用餐":
                # Keep a missed lunch as an option, not a second dinner.
                if ((start >= 660 and re.search("早餐|早茶|早点|早饭", _name(item) + str(item.get("time", ""))))
                        or (660 <= planned <= 870 and start > 900)
                        or (last_meal_end is not None and start < last_meal_end + 120)):
                    deferred.append(_name(item))
                    continue
            windows = opening_intervals(item.get("open_time"), date.weekday() if date else None)
            limit = min(1290, settings["return_by"] or 1290) if day == days else 1290
            home = _home_leg(item, settings, routes) if day == days else None
            if home and home["cutoff"] is not None and fixed is None:
                limit = min(limit, home["cutoff"] - int(item.get("free_minutes") or 0))
            window = next((w for w in windows if max(start, w[0]) + duration <= w[1]), None)
            if fixed is not None and (start != fixed or item["arrival_buffer"] < 0 or window and window[0] > fixed):
                deferred.append(_name(item))
                continue
            if windows and not window:
                deferred.append(_name(item))
                continue
            if window:
                start, limit = max(start, window[0]), min(limit, window[1])
            # Don't promise a museum visit late in the evening if hours are missing.
            if not window and start + duration > 17 * 60 and re.search("博物馆|博物院|纪念馆|展览馆", _name(item)):
                unverified.append(_name(item))
                deferred.append(_name(item))
                continue
            if start + duration > limit:
                deferred.append(_name(item))
                continue
            # Do not let an optional stop silently displace an already scheduled booking.
            if appointment and items.index(item) < items.index(appointment) and not preserve:
                next_leg = _leg(item, appointment, modes, routes, settings["intercity"])
                if start + duration + (next_leg.get("minutes") or 0) > meeting - 15:
                    deferred.append(_name(item))
                    continue
            if transfer:
                _outgoing(scheduled[-1], transfer)
                uncertain |= not transfer.get("minutes")
            elif day > 1 or previous:
                leg = incoming
                uncertain |= not leg.get("minutes")
            ready = start + duration
            free = min(240, int(item.get("free_minutes") or 0))
            if action == "用餐":
                last_meal_end = ready
            item["time"] = f"Day {day} | {_clock(start)} - {_clock(ready)} {action}"
            ready += free
            scheduled.append(item)
        if not scheduled:
            # Do not invent an arrival time or feed an impossible evening into tomorrow.
            scheduled = [items[0]]
            scheduled[0]["time"] = f"Day {day} | 当天安排待调整"
            ready = 0
        first, last = scheduled[0], scheduled[-1]
        if delay and delay["index"] > 0 and delay.get("arrival"):
            leg = delay["arrival"]
        if leg and day > 1 and previous and not leg.get("from_hotel"):
            leg["from_last_stop"] = True
        if leg:
            first["arrival_leg"] = leg
        if departure:
            first["earliest_start"] = departure
        if date:
            first["trip_date"] = date.isoformat()
        notes = []
        if day == days and settings.get("homebound"):
            home = _home_leg(last, settings, routes)
            last["return_leg"] = home
            if home["cutoff"] is None:
                notes.append("返程地点或路程未核实，请先确认到站时间。")
            elif not ready or ready > home["cutoff"]:
                home["conflict"] = True
                notes.append("当前安排可能赶不上返程，请提前结束或改签。")
            elif home["source"] != "route":
                notes.append("返程路程为估算，请核实接驳与班次。")
        if day == 1 and settings.get("homebound"):
            first["trip_return"] = settings["homebound"]
        if day == 1:
            notes.extend(settings.get("issues", []))
            if settings.get("origin") and not _point(previous):
                notes.append("未核实出发地，首段时间待确认。")
        if gap:
            notes.append(gap)
        if meeting is not None:
            if not appointment:
                notes.append(f"{_clock(meeting)} 有预约，集合地点待核实，尚未计入路程。")
            elif appointment not in scheduled or not ready:
                notes.append(f"无法按时到达{_name(appointment)}的 {_clock(meeting)} 预约，请调整行程。")
            else:
                notes.append(f"{_name(appointment)} {_clock(meeting)} 预约，请在 {_clock(meeting-15)} 前到场。")
        if requested:
            failed = [n for n in items if n.get("requested_order") and (n not in scheduled or not ready)]
            if failed:
                notes.append("指定顺序与时间冲突，请调整：" + "、".join(map(_name, failed)) + "。")
            elif not gap:
                first["wish_order"] = " → ".join(_name(n) for n in scheduled if n.get("requested_order"))
        if leg and leg.get("lunch_break"):
            notes.append("已在转场途中另留 45 分钟吃午餐。")
        if uncertain:
            notes.append("部分地点缺少位置，时间暂按原计划预留，请先核对路程。")
        if deferred:
            if not ready:
                notes.append("当天无法按时抵达或游览，请拆分转场或调整日期。待重新安排：" + "、".join(deferred) + "。")
            else:
                if unverified:
                    notes.append("晚间开放时间待确认，" + "、".join(unverified) + "改为备选。")
                others = [name for name in deferred if name not in unverified]
                if others:
                    notes.append("考虑路程、用餐和开放时间，以下地点改为备选：" + "、".join(others) + "。")
        if notes:
            first["schedule_note"] = "".join(notes)
        last.pop("transport", None)
        last.pop("transport_mode", None)
        last.pop("travel_minutes", None)
        day_offset = len(output)
        output.extend(scheduled)
        if day < days and (not settings["own_stay"] or hotels[day]):
            tomorrow = next(iter(stops[day + 1]), None)
            if preserve:
                chosen = next(iter(hotels[day]), None)
                if chosen and (not _point(chosen) or not _point(last)):
                    chosen = None
            else:
                chosen = _overnight(last, tomorrow, hotels[day], pool, previous, radius, settings)
            same_night = chosen in hotels[day]
            if not ready and leg and not leg.get("arrive"):
                missing.append(day)
                last["stay_note"] = "转场时间尚未确定，请先确认当晚落脚地及住宿。"
            elif chosen:
                hotel = _hotel_node(chosen, day, same_night)
                transfer = _leg(last, hotel, modes, routes)
                _outgoing(last, transfer)
                ready = max(18 * 60, ready + (transfer.get("minutes") or 0)) if ready and transfer.get("minutes") else 0
                checkin = _clock(ready) if 0 < ready < 1440 else "时间待确认"
                hotel["time"] = f"Day {day} | {checkin} 入住"
                again = previous and previous.get("is_hotel") and _point(previous) == _point(hotel) and _name(previous) == _name(hotel)
                hotel["stay_note"] = ("建议续住" if again else "建议入住") + " · 房价和余房需向酒店确认，尚未预订"
                if chosen.get("booked") and (same_night or settings["stay"]["habit"] == "已订好"):
                    hotel["booked"] = True
                    hotel["stay_note"] = "你已安排的住处 · 请核对地址"
                if settings["stay"]["needs"]:
                    hotel["stay_note"] += " · 需核实：" + settings["stay"]["needs"]
                if settings["nightly"]:
                    hotel["nightly_allowance"] = settings["nightly"]
                    hotel["rooms"] = settings["rooms"]
                output.append(hotel)
            else:
                missing.append(day)
                last["stay_note"] = f"建议在{_name(last)}附近住宿，暂未查到合适酒店。次日路程以本站为起点估算。"
        if settings["stay"]["habit"] == "已订好" and day in missing:
            last["stay_note"] = "未核实已订住处的位置，请补充完整名称；次日暂从末站估算。"
        _attach_day_path(output[day_offset:], routes)
        previous = output[-1] if ready else None
        ready = max(480, ready + 10 * 60 - 1440)
    plan["route"] = output
    plan["continuity"] = {**settings, "days": days, "missing_nights": missing, "empty_days": gaps}
    existing = plan.get("lodging_repair")
    plan["lodging_repair"] = {**(existing if isinstance(existing, dict) else {}), "missing_days": missing}


async def finish_itinerary(plan, days, prefs, hotels, toolbox, city, excluded=(), places=()):
    """Match one local suggestion per night. Preserve honest gaps when providers fail."""
    settings = preferences(prefs)
    radius = 3 if settings["modes"] == ["walk"] else 10
    banned = [str(term) for term in excluded if term]

    def acceptable(n):
        return (isinstance(n, Mapping) and _lodging(n) and _name(n) and _point(n)
                and not any(term in _name(n) for term in banned)
                and not any(part in str(n.get("type") or "") for part in ("停车场", "餐饮服务", "购物服务")))

    pool = [n for n in hotels or [] if acceptable(n)]
    groups = []
    for candidate in [plan, *(plan.get("plan_variants") or [])]:
        if not isinstance(candidate, dict) or not candidate.get("route"):
            continue
        stops, existing = _groups(candidate["route"], days)
        for day, entries in existing.items():
            existing[day] = [n for n in entries if acceptable(n)]
        groups.append((candidate, stops, existing))
    if not groups:
        return
    _, stops, existing = groups[0]
    pool.extend(n for entries in existing.values() for n in entries)
    places = [p for p in places if isinstance(p, Mapping) and _point(p)]
    places.extend(n for entries in stops.values() for n in entries if _point(n))
    orders = list(settings["orders"].values())[:15]
    names = {term for pair in orders for term in pair if term and term != "@food"
             and not any(matches(term, node) for node in places)}
    origin = settings["origin"]
    home = settings["homebound"]
    station = home.get("station")
    if station:
        names.add(station)
    if origin:
        names.add(origin)
    names.update(n for n in settings["meetings"].values() if n and not any(term in n for term in banned))
    stay = settings["stay"]
    booked = stay["address"] if stay["habit"] == "已订好" else ""
    if booked:
        names.add(booked)
    if names and hasattr(toolbox, "get_dynamic_pois"):
        results = await _lookups({term: toolbox.get_dynamic_pois(city, term, limit=8, play_worthy=False)
                                  for term in sorted(names, key=lambda t: (t not in (origin, booked, station), t))[:24]}, 5)
        for term, rows in results.items():
            if term == station:
                exact = [n for n in rows or [] if isinstance(n, Mapping) and _point(n) and _name(n) == term]
                if len({_point(n) for n in exact}) == 1:
                    home["lnglat"] = list(_point(exact[0]))
            for n in rows or []:
                if not isinstance(n, Mapping) or not _point(n) or not matches(term, n):
                    continue
                if term == origin and "origin_stop" not in settings:
                    settings["origin_stop"] = {"name": _name(n), "lnglat": list(_point(n))}
                if term == booked:
                    if acceptable(n):
                        pool.insert(0, dict(n, booked=True))
                        break
                else:
                    places.append(n)
    if hasattr(toolbox, "get_nearby_pois"):
        queries = {}
        for first, then in (pair for order in orders for pair in zip(order, order[1:])):
            if then != "@food":
                continue
            anchor = next((p for p in places if matches(first, p)), None)
            if anchor and not any(matches("@food", n) and dist(anchor, n) < 3 for n in places):
                point = _point(anchor)
                if point not in queries:
                    queries[point] = toolbox.get_nearby_pois(list(point), keywords="餐厅|饭店|当地菜", radius_km=5, limit=10, play_worthy=False)
        food = await _lookups(queries, 5)
        places.extend(n for rows in food.values() for n in rows or [] if isinstance(n, Mapping) and _point(n))
    arrange_orders(groups, settings, places, banned)
    for _, day_stops, _ in groups:
        for key, location in settings["meetings"].items():
            entries = day_stops.get(int(key))
            if not location or not entries or any(matches(location, n) for n in entries):
                continue
            found = next((p for p in places if matches(location, p) and not _lodging(p)
                          and not any(term in _name(p) for term in banned)), None)
            if found:
                position = next((i for i, n in enumerate(entries) if not n.get("requested_order")
                                 and _visit(n)[0] >= settings["appointments"][key]), len(entries))
                entries.insert(position, as_stop(found, int(key)))
    centers = set()
    if not settings["own_stay"] and not booked:
        for day in range(1, days):
            if stops[day] and not _nearest(stops[day][-1], pool, radius):
                point = _point(stops[day][-1])
                if point:
                    centers.add(point)
    if centers and hasattr(toolbox, "get_nearby_pois"):
        nearby = await _lookups({
            point: toolbox.get_nearby_pois(list(point), keywords=stay["kind"] or "酒店|宾馆|民宿", radius_km=radius, limit=10, play_worthy=False)
            for point in sorted(centers)
        }, 5)
        pool.extend(n for found in nearby.values() for n in found or [] if acceptable(n))

    # Give the road service priority on the overnight transitions. All alternatives
    # share these results. A missed deadline falls back to an explicitly labelled estimate.
    pairs = set()
    if home and _point(home):
        for item in stops[days][-5:]:
            if _point(item):
                pairs.add((_point(item), _point(home)))
    if settings.get("origin_stop") and stops[1] and _point(stops[1][0]):
        pairs.add((_point(settings["origin_stop"]), _point(stops[1][0])))
    for day in range(1, days):
        if not stops[day] or not stops[day + 1]:
            continue
        anchor = stops[day][-1]
        if not settings["own_stay"]:
            anchor = _overnight(anchor, stops[day + 1][0], existing[day], pool, None, radius, settings) or anchor
        a, b = _point(anchor), _point(stops[day + 1][0])
        if a and b and a != b:
            pairs.add((a, b))
    # Prioritise overnight and explicitly ordered legs, with a bounded routing budget.
    for d, entries in stops.items():
        for a, b in zip(entries, entries[1:]):
            if len(pairs) < 22 and (a.get("requested_order") or b.get("requested_order") or str(d) in settings["appointments"]) and _point(a) and _point(b):
                pairs.add((_point(a), _point(b)))
    routes = {}
    if pairs and hasattr(toolbox, "get_travel_options"):
        routes = await _lookups({
            (a, b): toolbox.get_travel_options(f"{a[0]},{a[1]}", f"{b[0]},{b[1]}", city)
            for a, b in sorted(pairs)
        }, 5)
    for candidate, stops, existing in groups:
        _schedule(candidate, days, settings, stops, existing, pool, routes, radius)
