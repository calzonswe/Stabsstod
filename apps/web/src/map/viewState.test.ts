// Map view state per user (M30, D6): centre and zoom kept in localStorage.

import { afterEach, describe, expect, it } from 'vitest';
import { loadMapView, saveMapView } from './viewState.js';

afterEach(() => localStorage.clear());

describe('map view state', () => {
  it('round-trips per user', () => {
    saveMapView('u1', { center: [18.07, 59.33], zoom: 11 });
    saveMapView('u2', { center: [11.97, 57.7], zoom: 9 });
    expect(loadMapView('u1')).toEqual({ center: [18.07, 59.33], zoom: 11 });
    expect(loadMapView('u2')).toEqual({ center: [11.97, 57.7], zoom: 9 });
  });

  it('missing, malformed or out-of-range values give null', () => {
    expect(loadMapView('nobody')).toBeNull();
    localStorage.setItem('stabsstod.mapView.bad', '{not json');
    expect(loadMapView('bad')).toBeNull();
    localStorage.setItem('stabsstod.mapView.bad2', JSON.stringify({ center: [500, 0], zoom: 3 }));
    expect(loadMapView('bad2')).toBeNull();
  });

  it('no user → nothing stored, nothing loaded', () => {
    saveMapView(undefined, { center: [18, 59], zoom: 5 });
    expect(localStorage.length).toBe(0);
    expect(loadMapView(undefined)).toBeNull();
  });
});
