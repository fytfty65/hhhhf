import test from "node:test";
import assert from "node:assert/strict";
import {
  defaultOverviewLayout,
  readOverviewLayout,
  routeDay,
} from "./tripOverview.ts";

test("invalid saved layouts recover without losing any overview module", () => {
  for (const raw of [null, "{broken", "{}", '{"order":null,"collapsed":[]}']) {
    assert.deepEqual(readOverviewLayout(raw), defaultOverviewLayout());
  }
  assert.deepEqual(
    readOverviewLayout(
      JSON.stringify({
        order: ["gallery", "removed-module", "gallery", "costs"],
        collapsed: ["timeline", "timeline", 1, "removed-module"],
      }),
    ),
    {
      order: ["gallery", "costs", "budget", "route", "forecast", "timeline"],
      collapsed: ["timeline"],
    },
  );
});

test("structured days take precedence and legacy route labels remain supported", () => {
  assert.equal(routeDay({ day: 3, time: "Day 1 09:00" }), 3);
  assert.equal(routeDay({ time: "Day 2 09:30" }), 2);
  assert.equal(routeDay({ day: 0, desc: "day 4 · 博物馆" }), 4);
  assert.equal(routeDay({ time: "09:30" }), 1);
});
