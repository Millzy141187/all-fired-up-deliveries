// Suggested stop order for one delivery day.
//
// The driver starts at the yard (NR19 2LA), drives to the round's main town,
// then works outward through the day's stops. Distances within a round are
// estimated from the postcode district; the yard-to-town mileage is the real
// road mileage already kept for each round in zones.ts.

import { postcodeDistrict, type DeliveryZone } from "./zones";

/** Rough average driving speed used only for the dashboard estimate. */
export const AVERAGE_SPEED_MPH = 20;
/** Shortest sensible hop between two stops, in road miles. */
export const MIN_LEG_MILES = 0.5;
/** Time allowed at each stop for unloading, in minutes. */
export const MINUTES_PER_DROP = 4;

/**
 * Local road miles from a round's main town to each postcode district.
 * These are planning estimates for the dashboard, not new booking limits.
 */
const LOCAL_ROAD_MILES: Record<string, Record<string, number>> = {
  dereham: {
    NR17: 8.5,
    NR19: 0.5,
    NR20: 4,
  },
  norwich: {
    NR1: 0.5,
    NR2: 1,
    NR3: 1.5,
    NR4: 3,
    NR5: 3.5,
    NR6: 4.5,
    NR7: 3,
    NR8: 5.5,
  },
  ipswich: {
    IP1: 0.5,
    IP2: 2,
    IP3: 3,
    IP4: 4,
    IP5: 6,
    IP6: 8,
    IP7: 10,
  },
  "kings-lynn": {
    PE30: 0.5,
    PE31: 18,
    PE32: 10,
    PE33: 12,
    PE34: 5,
    PE35: 8,
    PE36: 20,
    PE37: 15,
    PE38: 18,
  },
  cambridge: {
    CB1: 0.5,
    CB2: 2,
    CB3: 3,
    CB4: 4,
    CB5: 6,
  },
};

const FALLBACK_AREA_MILES = 6;

export function localRoadMiles(zoneId: string, district: string): number {
  return LOCAL_ROAD_MILES[zoneId]?.[district] ?? FALLBACK_AREA_MILES;
}

export interface RoutableOrder {
  id: string;
  ref: string;
  postcode: string;
  status?: string;
  /** Manual position within the day; 0 means "use the suggested order". */
  route_order?: number | null;
  created_at?: string;
}

export interface RouteStop<T extends RoutableOrder = RoutableOrder> {
  order: T;
  position: number;
  district: string;
  /** Estimated local road miles from the round's main town. */
  areaMiles: number;
  /** Miles from the yard or previous stop to this stop. */
  legMiles: number;
  legMinutes: number;
  cumulativeMiles: number;
  /** "from yard" for the first stop, otherwise "from stop N". */
  fromLabel: string;
}

export interface DayRoute<T extends RoutableOrder = RoutableOrder> {
  stops: RouteStop<T>[];
  /** Total driving for the day, including the return to the yard. */
  totalMiles: number;
  totalDrivingMinutes: number;
  /** Driving plus unloading time at every stop. */
  totalMinutes: number;
  returnMiles: number;
  roundMiles: number;
  manual: boolean;
  speedMph: number;
  minutesPerDrop: number;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function driveMinutes(miles: number): number {
  return Math.max(1, Math.round((miles / AVERAGE_SPEED_MPH) * 60));
}

export function routeOrder(order: RoutableOrder): number {
  return Number(order.route_order ?? 0) || 0;
}

export function isRoutable(order: RoutableOrder): boolean {
  return !["cancelled", "refunded", "expired", "abandoned"].includes(order.status ?? "");
}

function districtFor(order: RoutableOrder): string {
  return postcodeDistrict(order.postcode) ?? "";
}

function compareAuto(a: RoutableOrder, b: RoutableOrder, zone: DeliveryZone): number {
  return (
    localRoadMiles(zone.id, districtFor(a)) - localRoadMiles(zone.id, districtFor(b)) ||
    districtFor(a).localeCompare(districtFor(b)) ||
    (a.created_at ?? "").localeCompare(b.created_at ?? "") ||
    a.ref.localeCompare(b.ref)
  );
}

/**
 * Build the stop-by-stop run for an already ordered list.
 * Total mileage includes the return from the last stop to the yard.
 */
export function buildRoute<T extends RoutableOrder>(
  ordered: T[],
  zone: DeliveryZone,
  manual: boolean,
): DayRoute<T> {
  let cumulative = 0;
  let previousArea = 0;
  const stops = ordered.map((order, index) => {
    const district = districtFor(order);
    const areaMiles = localRoadMiles(zone.id, district);
    const legMiles =
      index === 0
        ? zone.roadMiles + areaMiles
        : Math.max(MIN_LEG_MILES, Math.abs(areaMiles - previousArea));
    previousArea = areaMiles;
    cumulative += legMiles;
    return {
      order,
      position: index + 1,
      district,
      areaMiles: round1(areaMiles),
      legMiles: round1(legMiles),
      legMinutes: driveMinutes(legMiles),
      cumulativeMiles: round1(cumulative),
      fromLabel: index === 0 ? "from the yard" : `from stop ${index}`,
    };
  });

  const returnMiles = stops.length ? zone.roadMiles + previousArea : 0;
  const drivingMiles = cumulative + returnMiles;
  const totalDrivingMinutes = driveMinutes(drivingMiles);
  return {
    stops,
    totalMiles: round1(drivingMiles),
    totalDrivingMinutes,
    totalMinutes: totalDrivingMinutes + stops.length * MINUTES_PER_DROP,
    returnMiles: round1(returnMiles),
    roundMiles: zone.roadMiles,
    manual,
    speedMph: AVERAGE_SPEED_MPH,
    minutesPerDrop: MINUTES_PER_DROP,
  };
}

function routeMiles<T extends RoutableOrder>(ordered: T[], zone: DeliveryZone): number {
  let cumulative = 0;
  let previousArea = 0;
  ordered.forEach((order, index) => {
    const area = localRoadMiles(zone.id, districtFor(order));
    const leg = index === 0 ? zone.roadMiles + area : Math.max(MIN_LEG_MILES, Math.abs(area - previousArea));
    previousArea = area;
    cumulative += leg;
  });
  return cumulative + (ordered.length ? zone.roadMiles + previousArea : 0);
}

/**
 * Insert a new stop where it adds the least driving, keeping the relative order
 * of the stops Noah has already put in place.
 */
function bestInsertIndex<T extends RoutableOrder>(
  order: T,
  ordered: T[],
  zone: DeliveryZone,
): number {
  let bestIndex = ordered.length;
  let bestMiles = Infinity;
  for (let index = 0; index <= ordered.length; index++) {
    const candidate = [...ordered.slice(0, index), order, ...ordered.slice(index)];
    const miles = routeMiles(candidate, zone);
    // Ties go after the existing stop so a same-town stop keeps its neighbours.
    if (miles <= bestMiles + 1e-9) {
      bestMiles = miles;
      bestIndex = index;
    }
  }
  return bestIndex;
}

/**
 * Suggested driving order for one day. Manual positions are kept in their
 * relative order; any new, unpinned orders are slotted in at the best point.
 */
export function planDayRoute<T extends RoutableOrder>(
  orders: T[],
  zone: DeliveryZone,
): DayRoute<T> {
  const active = orders.filter(isRoutable);
  const manual = active
    .filter((order) => routeOrder(order) > 0)
    .sort(
      (a, b) =>
        routeOrder(a) - routeOrder(b) ||
        (a.created_at ?? "").localeCompare(b.created_at ?? "") ||
        a.ref.localeCompare(b.ref),
    );
  const auto = active
    .filter((order) => routeOrder(order) <= 0)
    .sort((a, b) => compareAuto(a, b, zone));

  if (!manual.length) return buildRoute(auto, zone, false);

  const ordered: T[] = [...manual];
  for (const order of auto) {
    ordered.splice(bestInsertIndex(order, ordered, zone), 0, order);
  }
  return buildRoute(ordered, zone, true);
}
