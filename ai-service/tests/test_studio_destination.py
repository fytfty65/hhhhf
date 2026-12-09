import asyncio
import os
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from core.studio_destination import coordinate, discover_destination


def toolbox(level="市", rows=None):
    return SimpleNamespace(
        amap_key="test-only",
        get_geocode=AsyncMock(return_value={"center": "120.5853,31.2989", "level": level, "adcode": "320500", "province": "江苏省", "city": "苏州市"}),
        get_dynamic_pois=AsyncMock(return_value=rows or []),
        get_nearby_pois=AsyncMock(return_value=rows or []),
    )


class StudioDestinationTest(unittest.IsolatedAsyncioTestCase):
    async def test_generic_city_uses_resolved_scope_and_only_real_local_points(self):
        t = toolbox(rows=[{"name": "园林", "location": "120.59,31.30", "type": "公园", "key": "never-return"},
                          {"name": "园林", "location": "120.59,31.30"},
                          {"name": "远在别处", "location": "104.05,30.67"},
                          {"name": "无效坐标", "location": "NaN,31.30"}])
        result = await discover_destination("苏州", t)
        self.assertTrue(result["available"])
        self.assertEqual(result["center"], [120.5853, 31.2989])
        self.assertEqual([p["name"] for p in result["places"]], ["园林"])
        self.assertEqual(t.get_dynamic_pois.call_args.args[0], "320500")
        self.assertNotIn("key", result["places"][0])
        t.get_nearby_pois.assert_not_awaited()

    async def test_specific_site_queries_actual_coordinate(self):
        t = toolbox(level="兴趣点")
        result = await discover_destination("苏州平江路", t)
        t.get_nearby_pois.assert_awaited_once()
        self.assertEqual(t.get_nearby_pois.call_args.args[0], result["center"])
        t.get_dynamic_pois.assert_not_awaited()

    async def test_no_key_or_unresolved_never_fabricates_places(self):
        t = toolbox()
        t.amap_key = ""
        self.assertFalse((await discover_destination("某个小镇", t))["available"])
        t.get_geocode.assert_not_awaited()
        t.amap_key = "test-only"
        t.get_geocode.return_value = {}
        self.assertFalse((await discover_destination("没有这个地点", t))["available"])
        t.get_dynamic_pois.assert_not_awaited()

    async def test_empty_or_timed_out_places_keep_valid_destination(self):
        for failure in (None, asyncio.TimeoutError()):
            t = toolbox()
            t.get_dynamic_pois.side_effect = failure
            result = await discover_destination("苏州", t)
            self.assertTrue(result["available"])
            self.assertEqual(result["places"], [])
            self.assertIn("已定位", result["message"])

    async def test_invalid_queries_do_not_call_provider(self):
        t = toolbox()
        for query in ("", " ", "地" * 81):
            self.assertFalse((await discover_destination(query, t))["available"])
        t.get_geocode.assert_not_awaited()

    def test_invalid_coordinates(self):
        for value in (None, [], "nan,23", "181,30", "120,91", "0,0", "bad"):
            self.assertIsNone(coordinate(value))


if __name__ == "__main__":
    unittest.main()
