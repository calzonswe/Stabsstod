// Map view state per user (M30): the map opens where this user left it.
// Kept per browser in localStorage, keyed by user id. Anything unreadable
// is ignored (the map then opens on the default view of Sweden).

export interface MapView {
  center: [number, number];
  zoom: number;
}

const PREFIX = 'stabsstod.mapView.';

export function loadMapView(userId: string | undefined): MapView | null {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(PREFIX + userId);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<MapView>;
    const [lng, lat] = Array.isArray(v.center) ? v.center : [];
    if (
      typeof lng !== 'number' ||
      typeof lat !== 'number' ||
      typeof v.zoom !== 'number' ||
      Math.abs(lng) > 180 ||
      Math.abs(lat) > 90 ||
      !Number.isFinite(v.zoom)
    ) {
      return null;
    }
    return { center: [lng, lat], zoom: v.zoom };
  } catch {
    return null;
  }
}

export function saveMapView(userId: string | undefined, view: MapView): void {
  if (!userId) return;
  try {
    localStorage.setItem(PREFIX + userId, JSON.stringify(view));
  } catch (err) {
    console.error('map view: could not store the view state', err);
  }
}
