import unittest

from core.journey_continuity import finish_itinerary
from core.plan_quality import parse_clock


def stop(day, name, x, y, **fields):
    return dict(day=day, location=name, lnglat=[x, y], time="Day %s | 08:30 - 10:30" % day, **fields)


def hotel(name, x, y):
    return dict(name=name, location=f"{x},{y}", type="住宿服务", lnglat=[x, y])


class Provider:
    def __init__(self):
        self.pairs = []
        self.searches = []

    async def get_nearby_pois(self, point, **kwargs):
        self.searches.append(point)
        return [dict(name="便利店", lnglat=point), hotel("测试山居酒店", point[0] + .001, point[1])]

    async def get_travel_options(self, a, b, city):
        self.pairs.append((a, b))
        return {"driving": {"duration_min": 210}, "transit": {"duration_min": 60}}


class ContinuityTest(unittest.IsolatedAsyncioTestCase):
    async def test_sichuan_fourteen_days(self):
        # Synthetic local fixtures only, not claims about real hotels or roads.
        areas = [(104.06, 30.66), (103.61, 31.0), (102.9, 31.0), (102.2, 30.8),
                 (101.9, 30.1), (102.8, 30.0), (103.0, 30.0)]
        route = []
        for day in range(1, 15):
            x, y = areas[(day - 1) // 2]
            route += [stop(day, "自然景区", x, y), stop(day, "本地小吃", x + .002, y, category="food")]
        p = {"route": route, "plan_variants": [{"route": route}]}
        provider = Provider()
        await finish_itinerary(p, 14, {"transport_modes": ["walk", "drive"]}, [], provider, "四川")
        for plan in (p, p["plan_variants"][0]):
            self.assertEqual(plan["continuity"]["missing_nights"], [])
            for day in range(1, 15):
                nodes = [n for n in plan["route"] if n["day"] == day]
                self.assertEqual(sum(bool(n.get("is_hotel")) for n in nodes), int(day < 14))
                if day < 14:
                    self.assertEqual(nodes[-1]["location"], "测试山居酒店")
                    self.assertIn("尚未预订", nodes[-1]["stay_note"])
                    self.assertTrue(nodes[-1]["is_hotel"])
                if day > 1:
                    self.assertEqual(nodes[0]["arrival_leg"]["origin"], "测试山居酒店")
                self.assertTrue(any(n.get("category") == "food" for n in nodes))
        self.assertEqual(len(provider.searches), 7)
        self.assertTrue(any(a.startswith("103.613") for a, _ in provider.pairs))

    async def test_cross_day_shift_closure_and_repeat_stay(self):
        p = {"route": [stop(1, "都江堰", 103.61, 31.0), stop(2, "川西景区", 102.5, 31.2),
                       stop(2, "上午展馆", 102.501, 31.2, open_time="08:00-11:00"),
                       stop(3, "森林", 102.51, 31.2), stop(4, "小镇", 102.52, 31.2)]}
        await finish_itinerary(p, 4, {"transport_modes": ["transit", "drive"]},
                               [hotel("河畔宾馆", 103.609, 31), hotel("溪边民宿", 102.503, 31.2)], Provider(), "四川")
        first = p["route"][2]
        self.assertEqual(first["arrival_leg"]["label"], "自驾")
        self.assertEqual(first["arrival_leg"]["source"], "route")
        self.assertGreaterEqual(parse_clock(first["time"]), 480 + 210)
        self.assertIn("上午展馆", first["schedule_note"])
        self.assertNotIn("上午展馆", [n["location"] for n in p["route"]])
        self.assertIn("续住", p["route"][-2]["stay_note"])
        self.assertEqual(p["route"][-1]["arrival_leg"]["origin"], "溪边民宿")

    async def test_unavailable_or_remote_lodging_has_explicit_gap(self):
        class Offline:
            async def get_nearby_pois(self, *args, **kwargs):
                raise TimeoutError()

            async def get_travel_options(self, *args, **kwargs):
                raise ConnectionError()
        p = {"route": [stop(1, "公园", 104, 31), stop(1, "远方酒店", 102, 30), stop(2, "河谷", 103, 31)]}
        await finish_itinerary(p, 2, {"transport_modes": ["walk"]}, [], Offline(), "四川")
        self.assertEqual(p["continuity"]["missing_nights"], [1])
        self.assertIn("公园附近", p["route"][0]["stay_note"])
        leg = p["route"][1]["arrival_leg"]
        self.assertEqual(leg["source"], "connection")
        self.assertFalse(leg["from_hotel"])
        self.assertGreater(parse_clock(p["route"][1]["time"]), 510)

    async def test_no_spurious_hotel_or_coordinates(self):
        p = {"route": [stop(1, "展馆", 0, 0), stop(2, "寺院", 104, 30)]}
        await finish_itinerary(p, 2, {"intent": "住宿自理"}, [], Provider(), "成都")
        self.assertEqual(p["route"][1]["arrival_leg"]["source"], "unknown")
        self.assertNotIn("stay_note", p["route"][0])
        self.assertEqual(p["continuity"]["missing_nights"], [])
        p = {"route": [stop(1, "展馆", 104, 30), stop(1, "临时酒店", 104, 30)]}
        await finish_itinerary(p, 1, {}, [], Provider(), "成都")
        self.assertEqual(len(p["route"]), 1)

    async def test_mode_selection_changes_leg_and_route_time(self):
        for modes, expected in [(["walk", "taxi"], "打车"), (["transit", "drive"], "公共交通")]:
            p = {"route": [stop(1, "景点", 104, 30), stop(2, "景点二", 104.25, 30)]}
            await finish_itinerary(p, 2, {"transport_modes": modes}, [], Provider(), "成都")
            self.assertEqual(p["route"][-1]["arrival_leg"]["label"], expected)

    async def test_closed_first_stop_recomputes_from_hotel(self):
        p = {"route": [stop(1, "古镇", 104, 30),
                       stop(2, "只开半小时的展馆", 103.9, 30, open_time="08:00-08:30"),
                       stop(2, "远端湖泊", 102, 30)]}
        await finish_itinerary(p, 2, {"transport_modes": ["drive"]}, [], Provider(), "四川")
        first = p["route"][-1]
        self.assertEqual(first["location"], "远端湖泊")
        self.assertGreater(first["arrival_leg"]["straight_km"], 150)
        self.assertGreater(parse_clock(first["time"]), 720)

    async def test_empty_day_and_extreme_distance_do_not_claim_arrival(self):
        p = {"route": [stop(1, "海边", 123, 30), stop(2, "雪山", 90, 31), stop(4, "草原", 100, 31)]}
        await finish_itinerary(p, 4, {"transport_modes": ["drive"]}, [hotel("海边客栈", 123, 30)], None, "四川")
        self.assertEqual(p["continuity"]["empty_days"], [3])
        self.assertEqual(p["continuity"]["missing_nights"], [2, 3])
        second = p["route"][2]
        self.assertIsNone(second["arrival_leg"]["arrive"])
        self.assertIn("待调整", second["time"])
        self.assertNotIn("08:30", second["time"])
        self.assertEqual(p["route"][-1]["arrival_leg"]["source"], "unknown")

    async def test_local_inventory_no_duplicates_or_stale_prices(self):
        p = {"route": [stop(1, "古镇", 104, 30), {**hotel("云间客栈", 104, 30), "day": 1, "cost_estimate": 300},
                       stop(1, "另一家酒店", 104.03, 30), stop(2, "茶馆", 104.001, 30), stop(3, "展馆", 104.005, 30)]}
        await finish_itinerary(p, 3, {}, [], None, "成都")
        nights = [n for n in p["route"] if n.get("is_hotel")]
        self.assertEqual([n["day"] for n in nights], [1, 2])
        self.assertEqual(nights[0]["cost_estimate"], 300)
        self.assertNotIn("cost_estimate", nights[1])
        self.assertIn("续住", nights[1]["stay_note"])

    async def test_gateway_request_seed_path_uses_latest_settings(self):
        import json
        from unittest.mock import AsyncMock, patch
        with patch.dict('os.environ', LLM_API_KEY='offline-test'):
            from api import agent

        prefs = {"mode": "solo", "role": "休闲漫步", "intent": "去成都玩两天", "trip_days": 2,
                 "transport_modes": ["walk", "drive"], "history_sequence": ["之前想去成都3天"]}
        msg = agent.GatewayMessage(type="negotiation_request", room_id="preview", user_id="test",
                                   payload={"current_request": {"user_preferences": prefs}})
        provider = Provider()
        with patch.object(agent, "ExpertToolbox", return_value=provider), \
             patch.object(provider, "get_coordinates", AsyncMock(return_value="104.07,30.66"), create=True), \
             patch.object(agent.event_bus, "emit", AsyncMock()), \
             patch.object(agent._semantic_cache, "lookup", AsyncMock(return_value=None)):
            result = await agent.run_negotiate(msg)
            messages = [json.loads(line) async for line in result.body_iterator]
        data = next(msg["payload"] for msg in messages if msg.get("type") == "final_route")
        self.assertEqual(data["continuity"]["modes"], ["walk", "drive"])
        self.assertEqual(data["continuity"]["days"], 2)
        self.assertEqual(sum(bool(n.get("is_hotel")) for n in data["route"]), 1)
        self.assertTrue(any(n.get("arrival_leg") for n in data["route"] if n["day"] == 2))

    async def test_no_back_to_back_meals_after_long_transfer(self):
        p = {"route": [
            stop(1, "都江堰", 103.61, 31.0),
            stop(2, "碧峰峡", 103.004, 30.071),
            {**stop(2, "面馆", 103.012, 29.992, category="food"), "time": "12:15 - 13:15"},
            {**stop(2, "砂锅鱼", 103.017, 29.996, category="food"), "time": "17:00 - 18:30"},
        ]}
        await finish_itinerary(p, 2, {"transport_modes": ["drive"]}, [hotel("河畔客栈", 103.619, 30.998)], None, "四川")
        second = [n for n in p["route"] if n["day"] == 2]
        self.assertEqual([n["location"] for n in second], ["面馆", "碧峰峡", "砂锅鱼"])
        self.assertLess(parse_clock(second[0]["time"]), 14 * 60 + 30)
        self.assertGreater(parse_clock(second[-1]["time"]) - parse_clock(second[0]["time"]), 180)
