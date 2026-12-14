import json
import unittest
from unittest.mock import patch

from core.journey_continuity import finish_itinerary
from core.journey_edits import edit_journey, NoChange
from core.journey_wishes import read_wishes
from core.plan_quality import opening_intervals
from core.text_parsing import parse_budget_amount


def stop(name, category="attraction", day=1, clock="08:30 - 10:00", x=103.612):
    return dict(day=day, name=name, lnglat=[x, 31.01], category=category, time=clock)


class Places:
    async def get_dynamic_pois(self, city, keywords, **kw):
        return [stop("都江堰景区"), stop("幸福饭店", "food")]

    async def get_nearby_pois(self, point, **kwargs):
        return [stop("便利店"), stop("景观公园"), stop("附近饭店", "food"), stop("松林酒店", "hotel")]


class WishesTest(unittest.IsolatedAsyncioTestCase):
    def test_budget(self):
        for text, total in [("人均3000元，全程14天", 6000), ("人均预算3000元", 6000), ("每人每天300元", 8400),
                            ("每天10点起床，先去都江堰", 0), ("每天去10个景点", 0), ("每天10:30出门", 0),
                            ("第一天预算300元", 300), ("酒店每晚300元", 0), ("总预算6,000元，酒店每晚300元", 6000)]:
            self.assertEqual(parse_budget_amount(text, 14, 2), total, text)

    async def test_wish_beats_morning_and_seed_order(self):
        p = {"route": [stop("早餐店", "food"), stop("古街"), stop("都江堰景区"), stop("地方饭店", "food")]}
        prefs = {"intent": "我想晚一些起床，然后先去都江堰再去另一个饭店"}
        await finish_itinerary(p, 1, prefs, [], Places(), "成都")
        first, then = p["route"][:2]
        self.assertEqual(first["name"], "都江堰景区")
        self.assertIn("10:00", first["time"])
        self.assertEqual(then["category"], "food")
        self.assertEqual(then["name"], "地方饭店")
        self.assertNotIn("早餐店", [row["name"] for row in p["route"]])
        self.assertIn("→", first["wish_order"])

    async def test_late_breakfast_is_not_a_lunch_candidate(self):
        p = {"route": [stop("早餐店", "food"), stop("都江堰景区")]}
        prefs = {"intent": "晚起一点，先去都江堰，然后找个饭店"}
        await finish_itinerary(p, 1, prefs, [], Places(), "成都")
        self.assertEqual([n["name"] for n in p["route"]], ["都江堰景区", "附近饭店"])
        self.assertIn("10:00", p["route"][0]["time"])

    async def test_exact_search_on_specific_day(self):
        p = {"route": [stop("文庙"), stop("古城", day=2)]}
        prefs = {"intent": "第二天十点起床，先去都江堰，再去幸福饭店"}
        await finish_itinerary(p, 2, prefs, [], Places(), "成都")
        second = [s for s in p["route"] if s["day"] == 2]
        self.assertEqual([n["name"] for n in second[:2]], ["都江堰景区", "幸福饭店"])
        self.assertGreaterEqual(second[0]["arrival_leg"]["depart"], "10:30")
        self.assertIn("08:30", p["route"][0]["time"])

    async def test_no_fictional_venue(self):
        p = {"route": [stop("古城")]}
        await finish_itinerary(p, 1, {"intent":"先去都江堰再去某某饭店"}, [], None, "成都")
        self.assertIn("没找到", p["route"][0]["schedule_note"])
        self.assertEqual(len(p["route"]), 1)

    async def test_hours(self):
        text = "周二至周日 09:00-17:00，周一闭馆"
        self.assertEqual(opening_intervals(text, 0), [(0, 0)])
        self.assertEqual(opening_intervals(text, 1), [(540, 1020)])
        for start, expected in [("2026-12-14", "待调整"), ("2026-12-15", "09:00")]:
            p = {"route": [dict(stop("博物馆"), open_time=text)]}
            await finish_itinerary(p, 1, {"start_date":start}, [], None, "成都")
            self.assertIn(expected, p["route"][0]["time"])
        p = {"route":[dict(stop("展馆", clock="11:30 - 12:30"),open_time="09:00-12:00，14:00-17:00")]}
        await finish_itinerary(p, 1, {}, [], None,"成都")
        self.assertIn("14:00", p["route"][0]["time"])

    async def test_swap_never_changes_type_or_other_days(self):
        for index, expected in enumerate(["景观公园","附近饭店","松林酒店"]):
            route = [stop("老公园"),stop("原饭店","food",clock="12:00 - 13:00"),stop("山居酒店","hotel"),stop("远山",day=2)]
            edit = {"action":"swap","day":1,"index":index,"name":route[index]["name"]}
            prefs = {"journey_options":{"edit":edit},"current_existing_route":route}
            result = await edit_journey(prefs,2,"成都",Places())
            self.assertEqual(result["route"][index]["name"],expected)
            self.assertEqual(result["route"][-1]["name"],"远山")
            if index == 2:
                self.assertEqual(result["route"][-1]["arrival_leg"]["origin"],expected)
            edit["search"] = "不存在的地点"
            with self.assertRaises(NoChange):
                await edit_journey(prefs,2,"成都",Places())

    async def test_first_swap_keeps_trip_values_and_undo(self):
        route = [dict(stop("古城"), trip_start="2026-12-17", trip_budget=900, stay_reserve=200,
                      requested_order=1, earliest_start=620, wish_order="古城", free_minutes=60)]
        edit = {"action":"swap", "day":1, "index":0, "name":"古城"}
        prefs = {"journey_options":{"edit":edit}, "current_existing_route":route}
        result = await edit_journey(prefs, 1, "成都", Places())
        first = result["route"][0]
        self.assertEqual(first["trip_date"], "2026-12-17")
        self.assertEqual(first["wish_order"], "景观公园")
        self.assertEqual(first["free_minutes"], 60)
        self.assertEqual(first["stay_reserve"], 200)
        self.assertEqual(first["trip_budget"], 900)
        edit["index"] = -1
        with self.assertRaises(NoChange):
            await edit_journey(prefs, 1, "成都", Places())
        edit.update(action="restore", index=0)
        restored = await edit_journey(prefs, 1, "成都", Places())
        self.assertEqual(restored["route"][0]["name"], "古城")

    async def test_booking_flag_never_replans_or_replaces(self):
        route = [stop("古城"), stop("老城客栈", "hotel"), stop("西湖", day=2)]
        edit = {"action":"booked", "day":1, "index":1, "name":"老城客栈"}
        prefs = {"journey_options":{"edit":edit}, "current_existing_route":route}
        revised = (await edit_journey(prefs,2,"成都",None))["route"]
        self.assertTrue(revised[1]["booked"])
        self.assertEqual(revised[0]["time"], route[0]["time"])
        self.assertEqual(revised[2]["time"], route[2]["time"])
        prefs["current_existing_route"] = revised
        edit["action"] = "swap"
        with self.assertRaises(NoChange):
            await edit_journey(prefs,2,"成都",Places())

    async def test_later_and_break(self):
        for action, clock in [("later","10:00"),("break","11:")]:
            route = [stop("古城"),stop("公园")]
            prefs = {"journey_options":{"edit":{"action":action,"day":1,"index":0}},"current_existing_route":route}
            result = await edit_journey(prefs,1,"成都",None)
            self.assertIn(clock,result["route"][int(action=="break")]["time"])

    async def test_wire_preferences(self):
        with patch.dict("os.environ",LLM_API_KEY="offline-test"):
            from api import agent
        from unittest.mock import AsyncMock
        prefs = dict(mode="solo",role="休闲漫步",intent="本次确认目的地：成都，计划游玩2天\n旅行心愿：晚一些起床，先去都江堰再去幸福饭店，人均预算3000元",
                     trip_days=2,journey_options={"travelers":2,"stay":{"rooms":1,"nightly":300}})
        provider = Places()
        provider.get_coordinates = AsyncMock(return_value="104.07,30.66")
        with patch.object(agent, "ExpertToolbox", return_value=provider), patch.object(agent.event_bus, "emit", AsyncMock()), patch.object(agent._semantic_cache, "lookup", AsyncMock(return_value=None)):
            for action in ["initial","swap"]:
                msg = agent.GatewayMessage(type="negotiation_request",room_id="test",user_id="test",payload={"current_request":{"user_preferences":prefs}})
                result = await agent.run_negotiate(msg)
                events = [json.loads(line) async for line in result.body_iterator]
                plan = next(m["payload"] for m in events if m.get("type")=="final_route")
                if action == "initial":
                    self.assertEqual(plan["route"][0]["trip_budget"],6000)
                    self.assertEqual(plan["route"][0]["stay_reserve"],300)
                    self.assertIn("10:00",plan["route"][0]["time"])
                    self.assertEqual(plan["route"][1]["name"],"幸福饭店")
                    prefs["current_existing_route"]=plan["route"]
                    prefs["journey_options"]["edit"]={"action":"swap","day":1,"index":1,"name":"幸福饭店"}
                else:
                    self.assertEqual(plan["route"][1]["name"],"附近饭店")
