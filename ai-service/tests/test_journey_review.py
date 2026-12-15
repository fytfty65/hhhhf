"""Regressions for reviewed wishes, protected times and non-persistent trials."""
import copy
import unittest

from core.journey_continuity import finish_itinerary
from core.journey_edits import NoChange, edit_journey, preview_journey
from core.journey_wishes import read_wishes


def node(name, x=104.05, time="08:00 - 09:00", day=1, category="attraction", **extra):
    return dict(name=name, day=day, lnglat=[x, 30.67], category=category, time=time, **extra)


class LocalPlaces:
    async def get_nearby_pois(self, *args, **kwargs):
        return [
            node("博物馆古玩商店"), node("古城博物馆(暂停开放)"), node("公园"),
            node("饭店甲", 104.059, category="food"), node("饭店乙", 104.062, category="food"),
            node("饭店乙", 104.062, category="food"), node("饭店丙", 104.07, category="food"),
        ]

    async def get_dynamic_pois(self, city, keywords, **kwargs):
        return [node("成都东站", 104.02)]

    async def get_travel_options(self, origin, dest, city):
        # A is closest to the first visit but has a lengthy detour afterwards.
        a, b = [float(x.split(",")[0]) for x in (origin, dest)]
        minutes = {104.059: 60, 104.062: 10, 104.07: 130}.get(a, 15)
        if b == 104.062:
            minutes = 10
        return {"transit": {"duration_min": minutes}}


class ReviewTest(unittest.IsolatedAsyncioTestCase):
    def test_chinese_clock(self):
        for text, expected in [
            ("想下午两点再出发", 840), ("下午2:30出发", 870), ("十点半起床", 660),
            ("下午三点十五分出门", 915), ("中午十二点出发", 720), ("上午九点出发", 540),
            ("凌晨十二点出发", 0), ("晚上八点出门", 1200), ("中午一点出发", 780),
            ("晚一点起床", 600), ("下午两点半起床", 900), ("09：30出发", 570)
        ]:
            with self.subTest(text=text):
                self.assertEqual(read_wishes({"intent": text})["departures"]["0"], expected)
        self.assertTrue(read_wishes({"intent": "25点起床"})["issues"])

    def test_manual_override_and_multiple_orders(self):
        prefs = dict(intent="每天九点起床，第二天11点出发，第三天下午两点出发",
                     journey_options={"dayDepartures": {"2": "12:00"}, "prepMinutes": 45})
        self.assertEqual(read_wishes(prefs)["departures"], {"0": 585, "2": 720, "3": 840})
        self.assertEqual(read_wishes({"intent": "先去都江堰再去古城饭店，下午先去文殊院再去宽窄巷子"})["orders"]["1"],
                         ["都江堰", "古城饭店", "文殊院", "宽窄巷子"])
        self.assertEqual(read_wishes({"intent": "先去都江堰，再去青城山，最后到宽窄巷子"})["orders"]["1"],
                         ["都江堰", "青城山", "宽窄巷子"])
        self.assertEqual(read_wishes({"intent": "先去都江堰，再找一家当地人喜欢的川菜馆"})["orders"]["1"],
                         ["都江堰", "@food"])
        self.assertTrue(read_wishes({"intent":"下午两点集合，下午三点预约"})["issues"])

    async def test_per_day_including_origin_and_overnight(self):
        plan = {"route": [node("甲公园"), node("乙公园", day=2)]}
        prefs = dict(intent="第一天10点起床，第二天11点出发，住宿自理",
                     journey_options={"origin":"成都东站"}, transport_modes=["transit"])
        await finish_itinerary(plan, 2, prefs, [], LocalPlaces(), "成都")
        a, b = plan["route"]
        self.assertEqual(a["arrival_leg"]["depart"], "10:30")
        self.assertEqual(a["arrival_leg"]["origin"], "成都东站")
        self.assertIn("11:00", a["time"])
        self.assertEqual(b["arrival_leg"]["origin"], "甲公园")
        self.assertEqual(b["arrival_leg"]["depart"], "11:00")

    async def test_unresolved_origin_and_appointment_are_visible(self):
        plan = {"route": [node("甲公园")]}
        prefs = dict(intent="下午三点有预约", journey_options={"origin":"未知站"})
        await finish_itinerary(plan, 1, prefs, [], None, "成都")
        self.assertIn("未核实出发地", plan["route"][0]["schedule_note"])
        self.assertIn("集合地点待核实", plan["route"][0]["schedule_note"])

    async def test_fill_optional_visits_around_booking(self):
        plan = {"route":[node("太晚的公园",time="14:00 - 16:00"),node("讲解中心")]}
        prefs = dict(intent="下午三点有预约",journey_options={"meetingPlaces":{"1":"讲解中心"}})
        await finish_itinerary(plan,1,prefs,[],None,"成都")
        self.assertEqual(plan["route"][0]["name"], "讲解中心")
        self.assertIn("15:00",plan["route"][0]["time"])
        self.assertIn("太晚的公园",plan["route"][0]["schedule_note"])

    async def test_trials_rank_both_legs_protect_booking_and_check_freshness(self):
        route = [node("都江堰",time="11:00 - 13:00"),
                 node("原饭店",104.061,"13:15 - 14:15",category="food"),
                 node("讲解中心",104.075,"15:00 - 16:00",appointment=900)]
        original = copy.deepcopy(route)
        edit = dict(action="swap",name="原饭店",index=1,day=1)
        prefs = dict(current_existing_route=route,journey_options={"edit":edit},transport_modes=["transit"])
        choices = (await preview_journey(prefs,1,"成都",LocalPlaces()))["choices"]
        self.assertEqual(route, original)
        self.assertEqual(len(choices),3)
        self.assertEqual(choices[0]["name"], "饭店乙")
        self.assertEqual(choices[0]["duration"], 20)
        self.assertTrue(choices[1]["problem"])
        self.assertTrue(choices[2]["problem"])
        edit.update(choice=choices[0]["choice"], revision=choices[0]["revision"])
        plan = await edit_journey(prefs,1,"成都",LocalPlaces())
        self.assertEqual(plan["route"][1]["name"],"饭店乙")
        self.assertEqual(plan["route"][2]["appointment"],900)
        edit["revision"] = "stale"
        with self.assertRaises(NoChange):
            await edit_journey(prefs,1,"成都",LocalPlaces())
        edit.update(index=2,name="讲解中心")
        with self.assertRaises(NoChange):
            await preview_journey(prefs,1,"成都",LocalPlaces())

    async def test_wake_trial_and_rollback_on_conflict(self):
        edit = dict(action="wake",index=0,day=1,wake="10:15")
        route = [node("景区",time="08:00 - 10:00"),node("定时讲解",104.06,"15:00 - 16:00",appointment=900)]
        prefs = dict(current_existing_route=route,journey_options={"edit":edit,"prepMinutes":30})
        choices = (await preview_journey(prefs,1,"成都",LocalPlaces()))["choices"]
        self.assertIn("10:45",choices[0]["timeline"][0]["time"])
        self.assertEqual(route[0]["time"],"08:00 - 10:00")
        edit["wake"] = "13:30"
        conflict = (await preview_journey(prefs,1,"成都",LocalPlaces()))["choices"][0]
        self.assertIn("预约",conflict["problem"])
        self.assertNotIn("revision",conflict)
        with self.assertRaises(NoChange):
            await edit_journey(prefs,1,"成都",LocalPlaces())

    async def test_first_stop_uses_station_in_both_discovery_and_confirmation(self):
        origins = []

        class StationPlaces(LocalPlaces):
            async def get_nearby_pois(self, point, **kwargs):
                origins.append(point)
                return [node("车站公园", 104.03)]

        station = [104.02, 30.67]
        first = node("原景区", 104.19, arrival_leg={"origin": "成都东站", "origin_point": station})
        edit = dict(action="swap", index=0, day=1, name="原景区")
        prefs = dict(current_existing_route=[first], journey_options={"edit": edit}, transport_modes=["transit"])
        trial = (await preview_journey(prefs, 1, "成都", StationPlaces()))["choices"][0]
        edit.update(choice=trial["choice"], revision=trial["revision"])
        result = await edit_journey(prefs, 1, "成都", StationPlaces())
        self.assertEqual(origins, [station, station])
        self.assertEqual(result["route"][0]["arrival_leg"]["origin"], "成都东站")
        self.assertEqual(result["route"][0]["name"], "车站公园")

    async def test_no_shop_or_closed_attraction(self):
        prefs = dict(current_existing_route=[node("古城")],journey_options={"edit":dict(action="swap",index=0,day=1,name="古城")})
        choices = (await preview_journey(prefs,1,"成都",LocalPlaces()))["choices"]
        self.assertEqual([n["name"] for n in choices],["公园"])
