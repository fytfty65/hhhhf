import copy
import unittest

from core.journey_continuity import finish_itinerary
from core.journey_edits import preview_journey, edit_journey, NoChange


def stop(name, start, day=1, x=104.01, **extra):
    return dict(name=name, time=f"Day {day} | {start:02}:00 - {start+1:02}:00", day=day,
                lnglat=[x, 30.64], **extra)


class Map:
    async def get_dynamic_pois(self, city, term, **kwargs):
        return [stop("成都东站", 12, x=104.14)]

    async def get_travel_options(self, a, b, city):
        return {"transit": {"duration_min": 50 if b.startswith("104.14") else 15}}

    async def get_nearby_pois(self, *args, **kwargs):
        return [stop("城南酒店", 18, x=104.04, category="hotel", is_hotel=True)]


class TravelStage(unittest.IsolatedAsyncioTestCase):
    async def test_return_confirmed_or_unknown(self):
        prefs = dict(transport_modes=["transit"], journey_options=dict(
            returnStation="成都东站", returnTime="17:00", returnBuffer=40))
        for maps in (Map(), None):
            plan = {"route": [stop("公园", 11), stop("古城", 15)]}
            await finish_itinerary(plan, 1, prefs, [], maps, "成都")
            leg = plan["route"][-1]["return_leg"]
            if maps:
                self.assertEqual(leg["latest"], "15:30")
                self.assertEqual(len(plan["route"]), 1)
                self.assertIn("古城", plan["route"][0]["schedule_note"])
            else:
                self.assertIsNone(leg["latest"])
                self.assertIn("返程地点", plan["route"][0]["schedule_note"])

    async def test_delay_and_skip_protect_prefix_and_fixed_stops(self):
        route = [stop("已游览", 9), stop("公园", 11), stop("讲解", 15, appointment=900)]
        edit = dict(action="delay", day=1, index=1, name="公园", minutes=60)
        prefs = dict(transport_modes=["transit"], journey_options={"edit": edit}, current_existing_route=route)
        original = copy.deepcopy(route)
        choice = (await preview_journey(prefs, 1, "成都", Map()))["choices"][0]
        self.assertIn("12:00", choice["timeline"][1]["time"])
        self.assertEqual(choice["timeline"][0]["time"], route[0]["time"])
        edit["revision"] = choice["revision"]
        self.assertEqual((await edit_journey(prefs, 1, "成都", Map()))["route"][2]["appointment"], 900)
        edit.pop("revision")
        edit["minutes"] = 200
        with self.assertRaises(NoChange):
            await edit_journey(prefs, 1, "成都", Map())
        edit.update(action="skip", index=2, name="讲解")
        with self.assertRaises(NoChange):
            await edit_journey(prefs, 1, "成都", Map())
        edit.update(index=1, name="公园")
        self.assertEqual(len((await edit_journey(prefs, 1, "成都", Map()))["route"]), 2)
        self.assertEqual(route, original)

    async def test_skip_last_keeps_previous_reservation_and_moves_selection(self):
        route = [stop("讲解", 9, appointment=540, arrival_buffer=35), stop("公园", 11)]
        edit = dict(action="skip", day=1, index=1, name="公园")
        prefs = dict(journey_options={"edit": edit}, current_existing_route=route)
        result = await edit_journey(prefs, 1, "成都", Map())
        self.assertEqual(result["edit"]["index"], 0)
        self.assertEqual(result["route"][0]["arrival_buffer"], 35)
        self.assertEqual(result["route"][0]["time"], route[0]["time"])

    async def test_delay_before_same_hotel_cannot_silently_break_the_next_morning(self):
        hotel = stop("城南酒店", 22, x=104.14, is_hotel=True, booked=True)
        route = [stop("夜游", 20), hotel, stop("早市", 9, day=2, arrival_leg={"depart": "08:00"})]
        edit = dict(action="delay", day=1, index=0, name="夜游", minutes=30)
        prefs = dict(current_existing_route=route, journey_options={"edit": edit}, transport_modes=["transit"])
        with self.assertRaisesRegex(NoChange, "次日出发"):
            await edit_journey(prefs, 2, "成都", Map())
        edit["minutes"] = 5
        result = await edit_journey(prefs, 2, "成都", Map())
        self.assertTrue(result["route"][1]["booked"])
        self.assertEqual(result["route"][2]["arrival_leg"]["depart"], "08:00")

    async def test_fill_missing_night_and_reconnect(self):
        route = [stop("第一站", 10), stop("次日首站", 10, day=2, x=104.06)]
        edit = dict(action="stay", day=1, index=0, name="第一站")
        prefs = dict(current_existing_route=route, journey_options={"edit": edit}, transport_modes=["transit"])
        choice = (await preview_journey(prefs, 2, "成都", Map()))["choices"][0]
        self.assertEqual(choice["duration"], 30)
        edit.update(choice=choice["choice"], revision=choice["revision"])
        result = (await edit_journey(prefs, 2, "成都", Map()))["route"]
        self.assertTrue(result[1]["is_hotel"])
        self.assertEqual(result[2]["arrival_leg"]["origin"], "城南酒店")

    async def test_fourteen_days_missing_nights_and_unverified_connections(self):
        route = [stop(f"景区{i}", 14, i, x=104.01 + (i % 2)*.55) for i in range(1, 15)]
        plan = dict(route=route)
        await finish_itinerary(plan, 14, dict(journey_options={"intercity":"高铁 / 火车"}), [], None, "四川")
        self.assertEqual(plan["continuity"]["missing_nights"], list(range(1,14)))
        for n in plan["route"][1:]:
            self.assertEqual(n["arrival_leg"]["source"], "connection")
            self.assertTrue(n["arrival_leg"]["from_last_stop"])

    async def test_only_two_booked_nights_on_a_fourteen_day_route(self):
        route = []
        for d in range(1, 15):
            x = 104.01 if d <= 3 else 104.52 if d < 13 else 104.99
            route.append(stop(f"景点{d}", 14, d, x=x))
            if d <= 2:
                route.append(stop("城南酒店", 18, d, x=104.02, is_hotel=True, booked=True))
        plan = dict(route=route)
        hotels = [stop("山间客栈", 18, x=104.51, is_hotel=True)]
        await finish_itinerary(plan, 14, dict(journey_options={"intercity": "高铁 / 火车"}), hotels, None, "四川")
        stays = [s for s in plan["route"] if s.get("is_hotel")]
        self.assertEqual([s["day"] for s in stays if s.get("booked")], [1, 2])
        self.assertEqual(plan["continuity"]["missing_nights"], [13])
        self.assertEqual(len(stays), 12)
        for d in range(2, 15):
            prev = [s for s in plan["route"] if s["day"] == d-1][-1]
            current = next(s for s in plan["route"] if s["day"] == d)
            self.assertEqual(current["arrival_leg"]["origin"], prev["name"])

    async def test_hotel_trials_do_not_spend_all_three_slots_on_one_district(self):
        class Areas(Map):
            async def get_nearby_pois(self, point, **kwargs):
                return [stop(f"酒店{point[0]}-{i}", 18, x=point[0]+.001*i, is_hotel=True) for i in range(4)]

        edit = dict(action="stay", day=1, index=0, name="古城")
        prefs = dict(current_existing_route=[stop("古城", 10), stop("山间", 10, day=2, x=104.41)],
                     journey_options={"edit": edit}, transport_modes=["drive"])
        choices = (await preview_journey(prefs, 2, "四川", Areas()))["choices"]
        self.assertEqual({c["area"] for c in choices}, {"今晚末站附近", "两站之间", "明早首站附近"})
        self.assertTrue(all(len(c["legs"]) == 2 for c in choices))
