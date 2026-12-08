// circleFromRing (D6): a drawn circle is stored as its polygon plus the
// exact centre and radius (plan.md §5.7).

import { describe, expect, it } from 'vitest';
import { circleFromRing, haversineM } from './circle.js';

/** A web-mercator circle ring like terra-draw draws (64 segments). */
function mercatorRing(center: [number, number], radiusM: number, steps = 64): [number, number][] {
  const R = 6378137;
  const toX = (lng: number) => (lng * Math.PI * R) / 180;
  const toY = (lat: number) => R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  const fromX = (x: number) => (x / R) * (180 / Math.PI);
  const fromY = (y: number) => (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * (180 / Math.PI);
  const scale = 1 / Math.cos((center[1] * Math.PI) / 180);
  const cx = toX(center[0]);
  const cy = toY(center[1]);
  const ring: [number, number][] = [];
  for (let i = 0; i < steps; i++) {
    const a = (2 * Math.PI * i) / steps;
    ring.push([fromX(cx + radiusM * scale * Math.cos(a)), fromY(cy + radiusM * scale * Math.sin(a))]);
  }
  ring.push(ring[0]!);
  return ring;
}

describe('circleFromRing', () => {
  it('recovers centre and radius of a drawn circle', () => {
    const c = circleFromRing(mercatorRing([18.07, 59.33], 500));
    expect(c.center[0]).toBeCloseTo(18.07, 5);
    expect(c.center[1]).toBeCloseTo(59.33, 5);
    expect(Math.abs(c.radiusM - 500)).toBeLessThan(5);
  });

  it('haversine: one degree of latitude is about 111 km', () => {
    expect(haversineM([18, 59], [18, 60]) / 1000).toBeCloseTo(111.2, 0);
  });
});
