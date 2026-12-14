"""城际交通参考价：用现有联网搜索取「高铁 / 机票 / 自驾」的公开价格区间。

为什么单独一条链路（2026-11-30 用户提问）
------------------------------------------
用户问："交通数据只有估算区间，那不能直接上网搜索资料吗？"
能，但必须守住口径（与 core/web_price_tool 一致）：

- 搜索摘要里的价格是**参考价**，不是某一班次的实时出票价，一律标「未核实」；
- 不抓携程/12306/同程等平台页面（登录态 + 动态渲染 + 风控，且违反其条款），
  只读搜索结果摘要，并给出来源链接让用户自己核验；
- 取不到就返回空，绝不编造数字。

该接口由网关在 `/planning/transport/options` 的供应商链路之后、静态估算之前调用；
失败/超时一律返回空对象，由网关继续用静态估算兜底，不影响主流程。
"""

from __future__ import annotations

import asyncio
import re
import time
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict

from core.train_12306 import search_trains
from core.web_price_tool import fetch_baidu, fetch_bing, fetch_sogou

# 检索源顺序：百度摘要最全（能直接给“421—598元”这种区间），
# 搜狗次之（机票摘要带“¥705 起”，火车票多为标题），Bing 对中文长查询会退化。
_PRICE_PROVIDERS: Tuple[Tuple[str, Any], ...] = (
    ("baidu", fetch_baidu),
    ("sogou", fetch_sogou),
    ("bing", fetch_bing),
)

router = APIRouter()

# 价格区间：421—598元 / 600-800 元 / 305至420元
_RANGE_RE = re.compile(r"(\d{2,5})\s*(?:[-–—~～至到]|元\s*[-–—~～至到]\s*)\s*(\d{2,5})\s*元")
# 单值：¥305 / 305元 / 305.5元
_SINGLE_RE = re.compile(r"[¥￥]\s*(\d{2,5}(?:\.\d+)?)|(\d{2,5}(?:\.\d+)?)\s*元")
# 时长：7小时30分 / 8 小时
_DURATION_RE = re.compile(r"(\d{1,2})\s*小时\s*(?:(\d{1,2})\s*分)?")

_MODE_MARKERS: Dict[str, Tuple[str, ...]] = {
    "train": ("高铁", "动车", "列车", "二等座", "火车", "12306"),
    "flight": ("机票", "航班", "经济舱", "飞机", "往返", "单程"),
    "drive": ("自驾", "过路费", "油费", "开车"),
}
_CLASS_MARKERS: Dict[str, Tuple[str, ...]] = {
    # 席别/舱位优先级：命中越具体，越可能是我们想展示的那档价格
    "train": ("二等座", "硬座", "硬卧", "一等座", "商务座"),
    "flight": ("经济舱", "特价", "折扣", "含税"),
    "drive": ("过路费", "油费"),
}
_PRICE_BOUNDS: Dict[str, Tuple[int, int]] = {
    "train": (20, 4000),
    "flight": (100, 20000),
    "drive": (50, 20000),
}
_YEARS = {2023, 2024, 2025, 2026, 2027}

# 同一「出发地→目的地」6 小时内不重复搜索：票价不是秒级波动数据，
# 而百度对连续搜索有风控（见 core/web_price_tool.fetch_baidu 的说明）。
_CACHE: Dict[str, Tuple[float, Dict[str, Any]]] = {}
_CACHE_TTL_SECONDS = 6 * 3600
_CACHE_MAX = 256
# 搜索源被风控时不要每次请求都重试（会把页面拖慢 3–4 秒），空结果短暂缓存。
_EMPTY_CACHE: Dict[str, float] = {}
_EMPTY_TTL_SECONDS = 10 * 60


class TransportPriceRequest(BaseModel):
    # 网关下发的 context 里这些字段可能为 null（例如 preferences 为空时），
    # 用 Optional + 兜底值，避免 FastAPI 直接 422 把整条交通页打成静态估算。
    model_config = ConfigDict(extra="ignore")
    origin: Optional[str] = None
    destination: Optional[str] = None
    start_date: Optional[str] = None
    travelers: Optional[int] = None
    currency: Optional[str] = None
    preferences: Optional[Dict[str, Any]] = None


def _text_of(row: Dict[str, Any]) -> str:
    return " ".join(
        str(row.get(key) or "") for key in ("title", "body", "snippet", "description")
    ).strip()


def _valid(value: float, mode: str) -> bool:
    low, high = _PRICE_BOUNDS[mode]
    number = float(value)
    return low <= number <= high and int(number) not in _YEARS


def _score_window(text: str, start: int, end: int, mode: str) -> int:
    """按价格附近的上下文打分：命中模式词 + 席别词越具体，可信度越高。"""
    window = text[max(0, start - 36) : min(len(text), end + 16)]
    score = 0
    for index, marker in enumerate(_MODE_MARKERS[mode]):
        if marker in window:
            score += 2
        elif marker in text:
            score += 1
    for index, marker in enumerate(_CLASS_MARKERS[mode]):
        if marker in window:
            # 二等座/经济舱这类具体席别权重最高；商务座等也保留但不优先
            score += 3 if index <= 1 else 1
    return score


def _extract_price(text: str, mode: str) -> Optional[Tuple[float, float, int]]:
    """从一段摘要里抽价格；优先区间，其次单值。返回 (low, high, score)。"""
    best: Optional[Tuple[float, float, int]] = None
    for match in _RANGE_RE.finditer(text):
        low, high = float(match.group(1)), float(match.group(2))
        if low > high:
            low, high = high, low
        if not (_valid(low, mode) and _valid(high, mode)):
            continue
        score = _score_window(text, match.start(), match.end(), mode)
        if best is None or score > best[2]:
            best = (low, high, score)
    if best is not None:
        return best
    for match in _SINGLE_RE.finditer(text):
        raw = match.group(1) or match.group(2)
        if not raw:
            continue
        value = float(raw)
        if not _valid(value, mode):
            continue
        score = _score_window(text, match.start(), match.end(), mode)
        # 单值必须贴住模式词，避免把景区门票/人均餐费当成交通价；
        # 带 ¥/￥ 前缀的（如“北京到成都机票 ¥705 起”）可信度更高，门槛放宽一档。
        threshold = 2 if match.group(1) else 4
        if score < threshold:
            continue
        if best is None or score > best[2]:
            best = (value, value, score)
    return best


def _extract_duration(text: str, mode: str) -> Optional[int]:
    """从摘要里抽全程时长（分钟）；只在明确是交通语境时采纳。"""
    if mode == "train" and not any(key in text for key in ("全程", "运行时间", "车程")):
        return None
    if mode == "flight" and not any(key in text for key in ("飞行", "航程", "直飞")):
        return None
    if mode == "drive":
        return None
    for match in _DURATION_RE.finditer(text):
        hours = int(match.group(1))
        minutes = int(match.group(2) or 0)
        if 0 < hours <= 24 and minutes < 60:
            return hours * 60 + minutes
    return None


def _sources(rows: List[Dict[str, Any]], limit: int = 3) -> List[Dict[str, str]]:
    out: List[Dict[str, str]] = []
    seen = set()
    for row in rows:
        url = str(row.get("url") or row.get("href") or "").strip()
        title = str(row.get("title") or "").strip()
        if not url.startswith("http") or url in seen:
            continue
        seen.add(url)
        out.append({"title": title[:80] or url[:60], "url": url})
        if len(out) >= limit:
            break
    return out


def _query_for(origin: str, destination: str, mode: str, provider: str) -> str:
    if mode == "train":
        if provider == "baidu":
            return f"{origin} 到 {destination} 高铁 二等座 票价"
        return f"{origin}到{destination}高铁二等座多少钱"
    if provider == "baidu":
        return f"{origin} 到 {destination} 机票 价格"
    return f"{origin}到{destination}机票多少钱"


def _eligible_rows(origin: str, destination: str, rows: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    # 只从**同时出现出发地与目的地**的摘要里取价：否则“成都飞三亚 168 元”
    # 这类别的线路会被误当成本线路的票价（实测踩过）。
    return [
        row for row in rows
        if origin in _text_of(row) and destination in _text_of(row)
    ]


def _best_price(
    origin: str, destination: str, mode: str, rows: List[Dict[str, Any]]
) -> Optional[Tuple[float, float, int]]:
    best: Optional[Tuple[float, float, int]] = None
    for row in _eligible_rows(origin, destination, rows):
        found = _extract_price(_text_of(row), mode)
        if found and (best is None or found[2] > best[2]):
            best = found
    return best


def _best_duration(
    origin: str, destination: str, mode: str, rows: List[Dict[str, Any]]
) -> Optional[int]:
    for row in _eligible_rows(origin, destination, rows):
        duration = _extract_duration(_text_of(row), mode)
        if duration:
            return duration
    return None


def _build_mode_entry(
    origin: str, destination: str, mode: str, rows: List[Dict[str, Any]]
) -> Dict[str, Any]:
    entry: Dict[str, Any] = {"mode": mode}
    best = _best_price(origin, destination, mode, rows)
    if best is not None:
        low, high, _ = best
        label = f"¥{low:.0f}/人起" if low == high else f"¥{low:.0f}–{high:.0f}/人"
        eligible = _eligible_rows(origin, destination, rows)
        entry.update(
            {
                "price_low": low,
                "price_high": high,
                "price_label": "参考价·未核实",
                "range_label": label,
                "price_status": "estimated",
                # 只在真的取到价时给出处，避免把泛结果链接挂到空价格上
                "sources": _sources(eligible),
            }
        )
    duration = _best_duration(origin, destination, mode, rows)
    if duration:
        entry["duration_minutes"] = duration
    return entry


async def _rows_until_price(
    origin: str, destination: str, mode: str
) -> List[Dict[str, Any]]:
    """按 _PRICE_PROVIDERS 顺序取结果，拿到可提取的价格就停。

    某一源被风控/超时就换下一个；都拿不到就返回已有摘要（通常为空）。
    """
    merged: List[Dict[str, Any]] = []
    for provider, fetcher in _PRICE_PROVIDERS:
        try:
            rows = await asyncio.wait_for(
                fetcher(_query_for(origin, destination, mode, provider), max_results=8),
                timeout=8,
            )
        except Exception:
            continue  # 风控/超时：换下一个源
        if not rows:
            continue
        for row in rows:
            item = dict(row)
            item["provider"] = provider
            merged.append(item)
        if _best_price(origin, destination, mode, merged) is not None:
            break
    return merged


@router.post("/planning/train-tickets")
async def train_tickets(req: TransportPriceRequest) -> Dict[str, Any]:
    """12306 官方真实票价：具体车次 + 发到时间 + 二等座价格 + 余票。"""
    origin = (req.origin or "").strip()
    destination = (req.destination or "").strip()
    date = (req.start_date or "").strip()
    if not date:
        from datetime import date as _date, timedelta

        date = (_date.today() + timedelta(days=1)).isoformat()
    if not origin or not destination:
        return {"trains": [], "query_date": date}
    trains = await search_trains(origin, destination, date, limit=3)
    return {"trains": trains, "query_date": date}


@router.post("/planning/transport-prices")
async def transport_prices(req: TransportPriceRequest) -> Dict[str, Any]:
    """返回高铁/机票的参考价区间；并发搜索，任一方式失败不影响其它方式。"""
    origin = (req.origin or "").strip()
    destination = (req.destination or "").strip()
    if not origin or not destination:
        return {"modes": {}, "note": "缺少出发地或目的地"}

    cache_key = f"{origin}|{destination}"
    cached = _CACHE.get(cache_key)
    if cached and (time.time() - cached[0]) < _CACHE_TTL_SECONDS:
        return cached[1]
    empty_at = _EMPTY_CACHE.get(cache_key)
    if empty_at and (time.time() - empty_at) < _EMPTY_TTL_SECONDS:
        return {
            "modes": {},
            "note": "搜索源暂时被限流，稍后会自动重试；当前先按估算价展示",
        }

    # 只搜高铁与机票：自驾没有可核实的统一票价口径（油费/过路费因人因车而异），
    # 继续沿用网关的“暂无可核实价格 + 高德核验路线”。
    modes_list = ("train", "flight")
    fetched = await asyncio.gather(
        *[_rows_until_price(origin, destination, mode) for mode in modes_list]
    )
    modes: Dict[str, Any] = {}
    for mode, rows in zip(modes_list, fetched):
        entry = _build_mode_entry(origin, destination, mode, rows)
        if entry.get("price_low") is not None:
            modes[mode] = entry
    result: Dict[str, Any] = {
        "modes": modes,
        "note": "联网搜索得到的参考价，不含具体班次与实时余票；请以 12306 / 航司官方页面为准",
    }
    if modes:
        if len(_CACHE) >= _CACHE_MAX:
            _CACHE.clear()
        _CACHE[cache_key] = (time.time(), result)
        _EMPTY_CACHE.pop(cache_key, None)
    else:
        if len(_EMPTY_CACHE) >= _CACHE_MAX:
            _EMPTY_CACHE.clear()
        _EMPTY_CACHE[cache_key] = time.time()
    return result
