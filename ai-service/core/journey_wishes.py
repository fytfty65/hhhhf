"""Constraints that must survive model output, seed templates and later route sorting."""
from __future__ import annotations

import re
from datetime import date, timedelta

from .plan_quality import parse_clock
from .travel_feasibility import node_lnglat, haversine_km
from .route_composition import is_lodging_node


def number(value, default=0, limit=9999999):
    try:
        return max(0, min(int(value), limit))
    except (TypeError, ValueError, OverflowError):
        return default


def options(prefs):
    value = prefs.get("journey_options")
    return value if isinstance(value, dict) else {}


def trip_date(start, day):
    try:
        return date.fromisoformat(start) + timedelta(days=day - 1)
    except (TypeError, ValueError, OverflowError):
        return None


def _cn(text):
    if not text:
        return 0
    if text.isdigit():
        return int(text)
    if "十" in text:
        a, b = text.split("十", 1)
        return 10 * (_cn(a) or 1) + _cn(b)
    return "零一二三四五六七八九".find(text.replace("两", "二"))


_DIGIT = r"[零一二两三四五六七八九十\d]{1,3}"
_TIME = re.compile(
    rf"(凌晨|早上|上午|中午|下午|傍晚|晚上)?\s*(?<!\d)({_DIGIT})"
    rf"(?:点(半|{_DIGIT}分?)?|:(\d{{2}})(?!\d))"
    r"(?:钟|左右|以后|之后|后|再|才|开始|前不要|前别|前不用|前不想|前不|\s){0,4}"
    r"(起床|起|出门|出发|游玩|安排|集合|预约|有预约|讲解)"
)
_LATE = re.compile(r"(?<!不)晚(?:一?些|一?点儿?|点儿?|些许)?(?:再)?(?:起床|起|出发|出门)|睡到自然醒|睡(?:个)?懒觉|不(?:想|要)?早起|(?:起床|出发|出门).{0,4}晚[点一]")
_NEXT = re.compile(r"[，,、\s]*(?:然后再|之后再|随后|然后|再|最后)(?:去|到|找|逛|游览)?")
_MEAL = re.compile(r"(?:附近|另|外|一|个|家|间|找|换|别的|其它|其他|不同的|吃|当地|特色|好吃的|小|点|顿|地道|的|去|到)*(?:饭店|餐馆|餐厅|美食|饭|午餐|午饭|晚饭|晚餐|馆子|小吃)(?:吃饭|吃午饭|吃晚饭|吧)?")


def _timings(text, opt, day_at):
    # Scope 0 is the trip default. A numbered day always overrides it.
    departures, wakes, deadlines, issues = {}, {}, {}, []
    prep = number(opt.get("prepMinutes"), 30, 180)
    if parse_clock(opt.get("departure")) is not None:
        departures["0"] = parse_clock(opt["departure"])
    for match in _TIME.finditer(text):
        period, hour, mins, digits, action = match.groups()
        # “晚一点起床” is a relative preference, not a 01:00 alarm.
        if hour == "一" and not period and text[:match.start()].endswith(("早", "晚")):
            continue
        h = _cn(hour)
        m = 30 if mins == "半" else _cn((mins or digits or "").rstrip("分"))
        if (period in ("下午", "傍晚", "晚上") and 1 <= h < 12) or (period == "中午" and 1 <= h < 5):
            h += 12
        if period == "凌晨" and h == 12:
            h = 0
        key = str(day_at(match.start()))
        if not 0 <= h <= 23 or not 0 <= m <= 59:
            issues.append("请核对时间「" + match[0].strip() + "」")
            continue
        clock = h * 60 + m
        if action in ("集合", "预约", "有预约", "讲解"):
            day = key if key != "0" else "1"
            if day in deadlines and deadlines[day] != clock:
                issues.append(f"第 {day} 天有多个预约，目前只能固定一个时间，请手动核对。")
            else:
                deadlines[day] = clock
            continue
        if action.startswith("起"):
            wakes[key] = clock
            clock += prep
        if clock >= 1440:
            issues.append("起床后的准备时间跨到了第二天，请改早一点")
        if not action.startswith("起") and key in wakes and clock < wakes[key] + prep:
            issues.append("出发时间早于起床和准备完成时间，请核对。")
            clock = wakes[key] + prep
        departures[key] = min(1439, clock)
    for match in _LATE.finditer(text):
        departures.setdefault(str(day_at(match.start())), 600)
    for field, dest in (("dayDepartures", departures), ("appointments", deadlines)):
        values = opt.get(field)
        if not isinstance(values, dict):
            continue
        for day, value in values.items():
            if not re.fullmatch(r"[0-9]|1[0-5]", str(day)):
                continue
            if value == "":
                dest.pop(str(day), None)
            elif isinstance(value, str) and re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", value):
                dest[str(day)] = parse_clock(value)
            if field == "dayDepartures":
                wakes.pop(str(day), None)
    return departures, wakes, deadlines, issues


def _ordered_stops(text, day_at):
    orders = {}
    for match in re.finditer(r"(?<!不)(?:先去|先到|先逛|先游览|第一站(?:去|是|到)?)", text):
        tail = text[match.end():match.end()+240]
        terms = []
        while tail and len(terms) < 10:
            end = re.search(r"[。，,；;\n、]|(?:然后再|之后再|随后|然后|再去|再到|再找|再逛|最后)", tail)
            term = tail[:end.start() if end else len(tail)].strip(" 了「」【】")
            if not 1 <= len(term) <= 40 or term.startswith(("先去", "先到", "第")):
                break
            if _MEAL.fullmatch(term) or re.fullmatch(r"(?:另?一?家|附近|当地人).{0,16}(?:菜馆|饭馆|餐厅|饭店|馆子)", term):
                term = "@food"
            else:
                term = re.sub(r"吃(?:饭|午饭|晚饭)$", "", term)
            terms.append(term)
            sep = _NEXT.match(tail, end.start()) if end else None
            if not sep:
                break
            tail = tail[sep.end():]
        if terms and terms[0] not in ("@food", "酒店"):
            orders.setdefault(str(day_at(match.start()) or 1), []).extend(terms)
    return orders


def read_wishes(prefs):
    opt = options(prefs)
    raw = str(prefs.get("intent") or "")
    text = raw.split("旅行心愿：")[-1] if "旅行心愿：" in raw else ("" if raw.startswith("本次确认目的地") else raw)
    text = text.replace("：", ":")
    stay = opt.get("stay") if isinstance(opt.get("stay"), dict) else {}
    price = re.search(r"(?:一晚|每晚|每间|住宿预算|酒店预算)[^\d，。]{0,6}(\d{2,6})", text)
    days = [(m.start(), _cn(m[1])) for m in re.finditer(r"(?:第([一二两三四五六七八九十\d]{1,3})天|每天|每日|全程)", text)]

    def day_at(position):
        return next((d for pos, d in reversed(days) if pos < position), 0)

    departures, wakes, deadlines, issues = _timings(text, opt, day_at)
    orders = _ordered_stops(text, day_at)
    points = opt.get("meetingPlaces")
    meetings = {k: str(points.get(k) or "").strip()[:80] for k in deadlines} if isinstance(points, dict) else {}
    default = next(iter(departures), "0")
    station = str(opt.get("returnStation") or "").strip()[:80]
    train = parse_clock(opt.get("returnTime"))
    return {
        "homebound": {"station": station, "time": train, "buffer": number(opt.get("returnBuffer"), 40, 240)}
        if station and train is not None else {},
        "departure": departures.get(default, 0), "departure_day": int(default),
        "departures": departures, "wakes": wakes, "appointments": deadlines, "issues": issues,
        "origin": str(opt.get("origin") or "").strip()[:80], "meetings": meetings,
        "orders": orders, "travelers": number(opt.get("travelers"), 1, 30) or 1,
        "pace": opt.get("pace") if opt.get("pace") in ("relaxed", "steady", "deep", "fast") else "",
        "stay": {k: str(stay.get(k) or "")[:80] for k in ("kind", "area", "habit", "address", "needs")},
        "rooms": number(stay.get("rooms"), 1, 30) or 1,
        "nightly": number(stay.get("nightly")) or (int(price[1]) if price else 0),
        "budget": number(opt.get("budget")),
        "intercity": str(opt.get("intercity") or "")[:16],
        "return_by": parse_clock(opt.get("returnBy")) or 0,
    }


def name(node):
    return str(node.get("name") or node.get("location") or "").strip()


def kind(node):
    category = str(node.get("planning_category") or node.get("category") or "")
    label = str(node.get("type") or "") + category + str(node.get("tags") or "")
    if is_lodging_node(node) or "住宿" in label or category in ("lodging", "hotel", "accommodation"):
        return "hotel"
    if category in ("food", "dining", "restaurant") or re.search(r"餐饮|餐馆|美食|寻味|用餐|午餐|晚餐|早餐|饭店|食府|面馆|餐厅|火锅", label + name(node)):
        return "food"
    return "visit"


def dist(a, b):
    x, y = node_lnglat(a), node_lnglat(b)
    return haversine_km(x, y) if x and y else float("inf")


def matches(term, node):
    if term == "@food":
        return kind(node) == "food" and not re.search("早餐|早茶|早点|早饭", name(node) + str(node.get("time", "")))
    n = name(node)
    if not term or term not in n or re.search(r"停车场|售票处|公交站|服务区|游客中心|卫生间|出入口", n):
        return False
    if name(node) != term and kind(node) == "food" and not re.search("餐|饭|面|食|馆|店|厨|锅|菜|楼|烤|茶|记|庄", term):
        return False
    return True


def as_stop(n, day, category=None):
    # Do not forward provider-only fields, map tokens or raw prices for lodging.
    out = {k: n[k] for k in ("id", "address", "photos", "amap_url", "region_city", "open_time", "type", "rating") if k in n}
    category = category or kind(n)
    out.update(name=name(n), location=name(n), lnglat=node_lnglat(n), day=day,
               category="attraction" if category == "visit" else category, is_hotel=category == "hotel")
    return out


def arrange_orders(groups, settings, candidates, banned):
    """Use each real place once. Keep a different day intact if it would become empty."""
    for _, stops, _ in groups:
        for day_key, terms in settings["orders"].items():
            day = int(day_key)
            current = stops.get(day, [])
            if not current:
                continue
            picked, missing = [], []
            original = list(current)
            for term in filter(None, terms):
                available = [*current, *candidates]
                locations = [n for n in available if matches(term, n) and node_lnglat(n)
                             and kind(n) != "hotel" and name(n) not in {name(row) for row in picked}
                             and not any(block in name(n) for block in banned)]
                if term == "@food":
                    anchor = picked[-1] if picked else current[0]
                    locations = [n for n in locations if dist(anchor, n) <= 10]
                    locations.sort(key=lambda n: dist(anchor, n))
                else:
                    locations.sort(key=lambda n: (name(n) != term, name(n) != term + "景区", len(name(n))))
                if not locations:
                    missing.append("附近餐厅" if term == "@food" else term)
                    continue
                found = locations[0]
                chosen = next((n for n in current if name(n) == name(found)), None)
                node = chosen or as_stop(found, day)
                if chosen:
                    current.remove(chosen)
                node["requested_order"] = len(picked) + 1
                picked.append(node)
                for d, other in stops.items():
                    if d != day and len(other) > 1:
                        other[:] = [n for n in other if name(n) != name(node)]
            if picked:
                # Rebuild the clock, rather than retaining a displaced dinner's old evening slot.
                current[:] = picked + current
            if missing:
                (current or original)[0]["wish_gap"] = "没找到可核实的" + "、".join(missing) + "，请核对名称或换个地点。"
