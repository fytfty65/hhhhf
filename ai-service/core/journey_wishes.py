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


def read_wishes(prefs):
    opt = options(prefs)
    raw = str(prefs.get("intent") or "")
    text = raw.split("旅行心愿：")[-1] if "旅行心愿：" in raw else ("" if raw.startswith("本次确认目的地") else raw)
    text = text.replace("：", ":")
    stay = opt.get("stay") if isinstance(opt.get("stay"), dict) else {}
    price = re.search(r"(?:一晚|每晚|每间|住宿预算|酒店预算)[^\d，。]{0,6}(\d{2,6})", text)
    departure = parse_clock(opt.get("departure")) or 0
    late = re.search(r"(?<!不)晚(?:一?些|一?点|一点儿|点儿|些许)?(?:再)?(?:起床|起|出发|出门)|睡到自然醒|睡(?:个)?懒觉|不(?:想|要)?早起|(?:起床|出发|出门).{0,4}晚[点一]", text)
    timing = re.search(r"([零一二两三四五六七八九十\d]{1,3})(?:点(半|\d{1,2}分?)?|:(\d{2}))(?:钟|左右|以后|之后|后|再|才|开始|前不|前不要|前别|前不用|前不想|\s){0,4}(起床|起|出门|出发|游玩|安排)", text)
    if timing and 0 <= _cn(timing[1]) <= 23:
        mins = 30 if timing[2] == "半" else int((timing[2] or timing[3] or "0").rstrip("分"))
        departure = _cn(timing[1]) * 60 + min(59, mins) + (30 if timing[4].startswith("起") else 0)
    elif late and not departure:
        departure = 600
    days = [(m.start(), _cn(m[1])) for m in re.finditer(r"第([一二两三四五六七八九十\d]{1,3})天", text)]
    def day_at(position):
        return next((d for pos, d in reversed(days) if pos < position), 0)
    # Keep names separate from the generic "找一家饭店" request.
    orders = {}
    pattern = (r"(?<!不)(?:先去|先到|先逛|先游览|第一站(?:去|是|到)?)([^。，,；;\n]{2,32}?)"
               r"(?:(?:[，,、\s]*)(?:然后再|之后再|随后|然后|再)(?:去|到|找|逛|游览)?([^，,。；;\n]{1,40})|(?=[。，,；;\n]|$))")
    for match in re.finditer(pattern, text):
        first, after = (s.strip(" 了「」【】") for s in (match[1], match[2] or ""))
        if not first or first in ("吃饭", "吃早餐", "酒店", "餐厅", "饭店"):
            continue
        generic = re.fullmatch(r"(?:附近|另|外|一|个|家|间|找|换|别的|其它|其他|不同的|吃|当地|特色|好吃的|小|点|顿|地道|的|去|到)*(?:饭店|餐馆|餐厅|美食|饭|午餐|午饭|晚饭|晚餐|馆子|小吃)(?:吃饭|吃午饭|吃晚饭|吧)?", after)
        orders[str(day_at(match.start()) or 1)] = [first, "@food" if generic else re.sub(r"吃(?:饭|午饭|晚饭)$", "", after)]
    scope = day_at((timing or late).start()) if timing or late else 0
    return {
        "departure": min(1439, departure), "departure_day": scope,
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
                    anchor = picked[0] if picked else current[0]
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
