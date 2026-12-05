import test from "node:test";
import assert from "node:assert/strict";
import { localRoadMiles, planDayRoute } from "../dist/route.mjs";

const norwich = {
  id: "norwich",
  name: "Norwich",
  dayLabel: "Tuesday",
  weekdays: [2],
  districts: [],
  roadMiles: 20,
};

const dereham = {
  id: "dereham",
  name: "Dereham & Swaffham",
  dayLabel: "Monday",
  weekdays: [1],
  districts: [],
  roadMiles: 4,
};

const order = (id, postcode, extra = {}) => ({
  id,
  ref: id.toUpperCase(),
  postcode,
  status: "confirmed",
  route_order: 0,
  created_at: "2026-12-01T10:00:00.000Z",
  ...extra,
});

test("groups same-town stops and sweeps outward to the outskirts", () => {
  const route = planDayRoute(
    [
      order("a", "NR8 6AA"),
      order("b", "NR2 2RN"),
      order("c", "NR2 3AA"),
      order("d", "NR1 1AA"),
    ],
    norwich,
  );

  assert.equal(route.manual, false);
  assert.deepEqual(
    route.stops.map((stop) => stop.order.id),
    ["d", "b", "c", "a"],
  );
  assert.deepEqual(
    route.stops.map((stop) => stop.position),
    [1, 2, 3, 4],
  );
  assert.deepEqual(
    route.stops.map((stop) => stop.district),
    ["NR1", "NR2", "NR2", "NR8"],
  );

  // Yard → NR1 is 20.5 miles; NR1 → NR2 0.5; the two NR2 stops stay
  // together; NR2 → NR8 is 4.5. The total includes the return to the yard.
  assert.deepEqual(
    route.stops.map((stop) => stop.legMiles),
    [20.5, 0.5, 0.5, 4.5],
  );
  assert.equal(route.totalMiles, 51.5);
  assert.equal(route.totalDrivingMinutes, 155);
  assert.equal(route.totalMinutes, 171);
  assert.equal(route.returnMiles, 25.5);
  assert.equal(route.stops[0].fromLabel, "from the yard");
  assert.equal(route.stops[1].fromLabel, "from stop 1");
});

test("keeps a manual order and slots a new stop in without unpicking it", () => {
  const route = planDayRoute(
    [
      order("out", "NR8 6AA", { route_order: 1 }),
      order("town", "NR2 2RN", { route_order: 2 }),
      order("new", "NR5 0AA"),
    ],
    norwich,
  );

  assert.equal(route.manual, true);
  const ids = route.stops.map((stop) => stop.order.id);
  assert.ok(ids.indexOf("out") < ids.indexOf("town"), "manual order should stick");
  assert.equal(ids.length, 3);
  assert.deepEqual(
    route.stops.map((stop) => stop.position),
    [1, 2, 3],
  );
});

test("keeps a fully manual sequence exactly and ignores cancelled stops", () => {
  const route = planDayRoute(
    [
      order("town", "NR2 2RN", { route_order: 2 }),
      order("out", "NR8 6AA", { route_order: 1 }),
      order("gone", "NR5 0AA", { status: "cancelled" }),
    ],
    norwich,
  );

  assert.equal(route.manual, true);
  assert.deepEqual(
    route.stops.map((stop) => stop.order.id),
    ["out", "town"],
  );
  assert.equal(route.stops[0].legMiles, 25.5);
  assert.equal(route.stops[1].legMiles, 4.5);
});

test("dereham uses its own round mileage and local distances", () => {
  assert.equal(localRoadMiles("dereham", "NR19"), 0.5);
  assert.equal(localRoadMiles("dereham", "NR20"), 4);
  assert.equal(localRoadMiles("dereham", "NR17"), 8.5);
  assert.equal(localRoadMiles("dereham", "NR2"), 6);

  const route = planDayRoute(
    [
      order("attleborough", "NR17 2AA"),
      order("dereham", "NR19 2LA"),
      order("swaffham", "NR20 4AB"),
    ],
    dereham,
  );
  assert.deepEqual(
    route.stops.map((stop) => stop.district),
    ["NR19", "NR20", "NR17"],
  );
  assert.deepEqual(
    route.stops.map((stop) => stop.legMiles),
    [4.5, 3.5, 4.5],
  );
  assert.equal(route.totalMiles, 25);
});
