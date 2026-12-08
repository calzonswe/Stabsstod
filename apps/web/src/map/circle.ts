// Circle geometry helpers (D6, plan.md §5.7).
//
// terra-draw draws a circle as a polygon ring (64 points) and only keeps the
// radius as a side property while drawing. We store the polygon (so every
// map, the wall display and the dashboard mini map can show it) plus the
// exact centre and radius in `payload.circle`.

const EARTH_RADIUS_M = 6371008.8;
const MERCATOR_R = 6378137;

/** Great-circle distance in metres between two [lng, lat] points. */
export function haversineM(a: readonly [number, number], b: readonly [number, number]): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

function round(n: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

/**
 * Centre and radius of a circle polygon ring. The centre is the mean of the
 * vertices in web-mercator space (terra-draw draws circles symmetric in that
 * space), the radius the mean ground distance from centre to the vertices.
 */
export function circleFromRing(ring: readonly (readonly number[])[]): {
  center: [number, number];
  radiusM: number;
} {
  // Drop the closing vertex (same as the first).
  const pts = ring.length > 1 ? ring.slice(0, -1) : ring;
  if (pts.length === 0) throw new Error('circleFromRing: empty ring');
  let sx = 0;
  let sy = 0;
  for (const [lng, lat] of pts) {
    sx += ((lng as number) * Math.PI * MERCATOR_R) / 180;
    sy += MERCATOR_R * Math.log(Math.tan(Math.PI / 4 + ((lat as number) * Math.PI) / 360));
  }
  const x = sx / pts.length;
  const y = sy / pts.length;
  const center: [number, number] = [
    round((x / MERCATOR_R) * (180 / Math.PI), 6),
    round((2 * Math.atan(Math.exp(y / MERCATOR_R)) - Math.PI / 2) * (180 / Math.PI), 6),
  ];
  let sum = 0;
  for (const p of pts) sum += haversineM(center, [p[0] as number, p[1] as number]);
  return { center, radiusM: round(sum / pts.length, 1) };
}
