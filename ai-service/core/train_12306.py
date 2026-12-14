"""12306 官方余票/票价查询（真实价格，非区间）。

数据来自 12306 官方公开查询接口，包含具体车次、发到时间、历时、二等座票价、余票状态。
口径：
- 票价为查询时刻 12306 返回的真实价格，但会员/学生/计次票等可能有差异，下单以 12306 为准；
- 只展示不代购，不保存任何用户身份信息；
- 车站代码表来自官方 station_name.js，缓存 24 小时后刷新。
"""

from __future__ import annotations

import asyncio
import time
from typing import Any, Dict, List, Optional, Tuple

import requests

_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)
_INIT_URL = "https://kyfw.12306.cn/otn/leftTicket/init"
_QUERY_URL = "https://kyfw.12306.cn/otn/leftTicket/query"
_PRICE_URL = "https://kyfw.12306.cn/otn/leftTicket/queryTicketPrice"
_STATION_URL = "https://kyfw.12306.cn/otn/resources/js/framework/station_name.js"
_OFFICIAL_URL = "https://www.12306.cn/index/"
_SEAT_LABELS = (
    ("O", "二等座"),
    ("M", "一等座"),
    ("9", "商务座"),
    ("1", "硬座"),
    ("3", "硬卧"),
    ("4", "软卧"),
)

_STATION_CACHE: Optional[Tuple[float, Dict[str, str]]] = None
_STATION_TTL_SECONDS = 24 * 3600


def _station_map(session: requests.Session) -> Dict[str, str]:
    global _STATION_CACHE
    if _STATION_CACHE and (time.time() - _STATION_CACHE[0]) < _STATION_TTL_SECONDS:
        return _STATION_CACHE[1]
    text = session.get(_STATION_URL, timeout=15).text
    mapping: Dict[str, str] = {}
    for part in text.split("@")[1:]:
        cells = part.split("|")
        if len(cells) >= 3:
            mapping[cells[1]] = cells[2]
    if mapping:
        _STATION_CACHE = (time.time(), mapping)
    return mapping


def _price_of(session: requests.Session, row: List[str], date: str) -> Tuple[float, str, str]:
    """返回 (价格, 席别, 余票说明)；价格拿不到时返回 (0, "", "")。"""
    try:
        resp = session.get(
            _PRICE_URL,
            params={
                "train_no": row[2],
                "from_station_no": row[16],
                "to_station_no": row[17],
                "seat_types": row[35],
                "train_date": date,
            },
            timeout=10,
        )
        data = (resp.json() or {}).get("data") or {}
    except Exception:
        return 0.0, "", ""
    for key, label in _SEAT_LABELS:
        raw = data.get(key)
        if not isinstance(raw, str) or not raw.startswith("¥"):
            continue
        try:
            price = float(raw.lstrip("¥"))
        except ValueError:
            continue
        if price <= 0:
            continue
        seat_left = row[30] if label == "二等座" else row[31] if label == "一等座" else ""
        left_text = "余票有" if seat_left in ("有", "充足") else (f"余票 {seat_left}" if seat_left.isdigit() else "")
        return price, label, left_text
    return 0.0, "", ""


def _query_sync(origin: str, destination: str, date: str, limit: int) -> List[Dict[str, Any]]:
    session = requests.Session()
    session.headers.update({"User-Agent": _UA, "Referer": _INIT_URL})
    session.get(_INIT_URL, timeout=12)
    stations = _station_map(session)
    from_code = stations.get(origin)
    to_code = stations.get(destination)
    if not from_code or not to_code:
        return []

    payload = session.get(
        _QUERY_URL,
        params={
            "leftTicketDTO.train_date": date,
            "leftTicketDTO.from_station": from_code,
            "leftTicketDTO.to_station": to_code,
            "purpose_codes": "ADULT",
        },
        timeout=12,
    ).json()
    rows = ((payload or {}).get("data") or {}).get("result") or []

    trains: List[Dict[str, Any]] = []
    for raw in rows:
        cells = str(raw).split("|")
        if len(cells) < 36:
            continue
        code = cells[3]
        # 只看高铁/动车/城际，时长取自 12306 的“历时”字段
        if not code[:1] in ("G", "D", "C"):
            continue
        duration = cells[10]
        hours, minutes = (duration.split(":") + ["0"])[:2]
        try:
            duration_minutes = int(hours) * 60 + int(minutes)
        except ValueError:
            duration_minutes = 0
        price, seat_label, left_text = _price_of(session, cells, date)
        trains.append(
            {
                "train_code": code,
                "depart_time": cells[8],
                "arrive_time": cells[9],
                "duration_minutes": duration_minutes,
                "price": price,
                "seat_label": seat_label,
                "seat_left": left_text,
                "from_station": origin,
                "to_station": destination,
                "official_url": _OFFICIAL_URL,
            }
        )
        if len(trains) >= 12:  # 先取一批再按“有价 + 耗时”排序
            break

    priced = [t for t in trains if t["price"] > 0]
    pool = priced or trains
    pool.sort(key=lambda t: (t["duration_minutes"] or 9999, t["price"] or 9999))
    return pool[:limit]


async def search_trains(
    origin: str, destination: str, date: str, limit: int = 3
) -> List[Dict[str, Any]]:
    """异步入口：查指定日期该线路的高铁/动车真实票价。"""
    if not origin or not destination or not date:
        return []
    try:
        return await asyncio.to_thread(_query_sync, origin, destination, date, limit)
    except Exception:
        return []
