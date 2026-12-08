// MapLibreTerraDrawAdapter tests (D6) — a fake map object stands in for
// MapLibre: the adapter must delegate projection to the map, attach
// terra-draw's pointer listeners to the map canvas, toggle map dragging and
// keep a GeoJSON source in sync with terra-draw's render calls.

import { describe, expect, it, vi, type Mock } from 'vitest';

import {
  MapLibreTerraDrawAdapter,
  TD_SOURCE_ID,
  type TdCallbacks as TerraDrawCallbacks,
  type TdStylingFunction as TerraDrawStylingFunction,
} from './MapLibreAdapter.js';

function fakeMap() {
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  const sources = new Map<string, { data: unknown; setData: (d: unknown) => void }>();
  const layers = new Map<string, unknown>();
  const map = {
    canvas,
    sources,
    layers,
    project: vi.fn((ll: { lng: number; lat: number }) => ({ x: ll.lng * 10, y: ll.lat * 10 })),
    unproject: vi.fn((pt: [number, number] | { x: number; y: number }) => {
      const [x, y] = Array.isArray(pt) ? pt : [pt.x, pt.y];
      return { lng: x / 10, lat: y / 10 };
    }),
    getCanvas: () => canvas,
    dragPan: { enable: vi.fn(), disable: vi.fn() },
    doubleClickZoom: { enable: vi.fn(), disable: vi.fn() },
    getSource: (id: string) => sources.get(id),
    addSource: vi.fn((id: string, spec: { data: unknown }) => {
      const src = {
        data: spec.data,
        setData(d: unknown) {
          src.data = d;
        },
      };
      sources.set(id, src);
    }),
    removeSource: vi.fn((id: string) => sources.delete(id)),
    getLayer: (id: string) => layers.get(id),
    addLayer: vi.fn((layer: { id: string }) => layers.set(layer.id, layer)),
    removeLayer: vi.fn((id: string) => layers.delete(id)),
  };
  return map;
}

function callbacks(): TerraDrawCallbacks & { onClick: Mock; onMouseMove: Mock; onReady: Mock } {
  return {
    getState: vi.fn(() => 'started'),
    onKeyUp: vi.fn(),
    onKeyDown: vi.fn(),
    onClick: vi.fn(),
    onMouseMove: vi.fn(),
    onDragStart: vi.fn(),
    onDrag: vi.fn(),
    onDragEnd: vi.fn(),
    onClear: vi.fn(),
    onReady: vi.fn(),
  } as never;
}

function pointer(type: string, x: number, y: number): PointerEvent {
  // jsdom has no PointerEvent constructor; a MouseEvent with isPrimary works
  // for the base adapter's listeners.
  const e = new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true });
  Object.defineProperty(e, 'isPrimary', { value: true });
  return e as PointerEvent;
}

describe('MapLibreTerraDrawAdapter', () => {
  it('project/unproject delegate to the map', () => {
    const map = fakeMap();
    const adapter = new MapLibreTerraDrawAdapter({ map: map as never });
    expect(adapter.project(18, 59)).toEqual({ x: 180, y: 590 });
    expect(map.project).toHaveBeenCalled();
    expect(adapter.unproject(180, 590)).toEqual({ lng: 18, lat: 59 });
    expect(map.unproject).toHaveBeenCalled();
  });

  it('the map event element is the MapLibre canvas', () => {
    const map = fakeMap();
    const adapter = new MapLibreTerraDrawAdapter({ map: map as never });
    expect(adapter.getMapEventElement()).toBe(map.canvas);
  });

  it('register attaches pointer listeners to the canvas, calls onReady; unregister detaches', () => {
    const map = fakeMap();
    const adapter = new MapLibreTerraDrawAdapter({ map: map as never });
    const cb = callbacks();
    adapter.register(cb);
    expect(cb.onReady).toHaveBeenCalledTimes(1);
    map.canvas.dispatchEvent(pointer('pointerdown', 50, 60));
    map.canvas.dispatchEvent(pointer('pointerup', 50, 60));
    expect(cb.onClick).toHaveBeenCalledTimes(1);
    const ev = cb.onClick.mock.calls[0]![0] as { lng: number; lat: number };
    expect(ev.lng).toBeCloseTo(5);
    expect(ev.lat).toBeCloseTo(6);
    map.canvas.dispatchEvent(pointer('pointermove', 70, 80));
    expect(cb.onMouseMove).toHaveBeenCalled();

    adapter.unregister();
    map.canvas.dispatchEvent(pointer('pointerdown', 50, 60));
    map.canvas.dispatchEvent(pointer('pointerup', 50, 60));
    expect(cb.onClick).toHaveBeenCalledTimes(1);
  });

  it('setDraggability toggles the map drag-pan, setDoubleClickToZoom the dblclick zoom', () => {
    const map = fakeMap();
    const adapter = new MapLibreTerraDrawAdapter({ map: map as never });
    adapter.setDraggability(false);
    expect(map.dragPan.disable).toHaveBeenCalled();
    adapter.setDraggability(true);
    expect(map.dragPan.enable).toHaveBeenCalled();
    adapter.setDoubleClickToZoom(false);
    expect(map.doubleClickZoom.disable).toHaveBeenCalled();
    adapter.setDoubleClickToZoom(true);
    expect(map.doubleClickZoom.enable).toHaveBeenCalled();
  });

  it('setCursor sets the canvas cursor', () => {
    const map = fakeMap();
    const adapter = new MapLibreTerraDrawAdapter({ map: map as never });
    adapter.setCursor('crosshair');
    expect(map.canvas.style.cursor).toBe('crosshair');
    adapter.setCursor('unset');
    expect(map.canvas.style.cursor).toBe('');
  });

  it('render puts terra-draw features (with their styling) into the GeoJSON source', () => {
    const map = fakeMap();
    const adapter = new MapLibreTerraDrawAdapter({ map: map as never });
    adapter.register(callbacks());
    const styling: TerraDrawStylingFunction = {
      polygon: () => ({
        pointColor: '#000000',
        pointWidth: 4,
        pointOutlineColor: '#ffffff',
        pointOutlineWidth: 1,
        polygonFillColor: '#ff0000',
        polygonFillOpacity: 0.3,
        polygonOutlineColor: '#00ff00',
        polygonOutlineWidth: 2,
        lineStringWidth: 2,
        lineStringColor: '#0000ff',
        zIndex: 10,
      }),
    };
    const poly = {
      type: 'Feature' as const,
      id: 'a',
      geometry: { type: 'Polygon' as const, coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
      properties: { mode: 'polygon' },
    };
    adapter.render({ created: [poly], updated: [], unchanged: [], deletedIds: [] }, styling);
    const src = map.sources.get(TD_SOURCE_ID)!;
    const data = src.data as { features: { id: string; properties: Record<string, unknown> }[] };
    expect(data.features).toHaveLength(1);
    expect(data.features[0]!.properties.polygonFillColor).toBe('#ff0000');
    expect(data.features[0]!.properties.zIndex).toBe(10);
    // Layers for every geometry type exist.
    expect(map.layers.size).toBeGreaterThanOrEqual(4);

    adapter.render(
      { created: [], updated: [{ ...poly, properties: { mode: 'polygon', x: 1 } }], unchanged: [], deletedIds: [] },
      styling,
    );
    expect((src.data as { features: unknown[] }).features).toHaveLength(1);
    adapter.render({ created: [], updated: [], unchanged: [], deletedIds: ['a'] }, styling);
    expect((src.data as { features: unknown[] }).features).toHaveLength(0);
  });

  it('clear removes the terra-draw layers and source', () => {
    const map = fakeMap();
    const adapter = new MapLibreTerraDrawAdapter({ map: map as never });
    adapter.register(callbacks());
    expect(map.sources.has(TD_SOURCE_ID)).toBe(true);
    adapter.clear();
    expect(map.sources.has(TD_SOURCE_ID)).toBe(false);
    expect([...map.layers.keys()].filter((k) => k.startsWith(TD_SOURCE_ID))).toEqual([]);
  });

  it('setSavedFeatures renders saved records in a separate source', () => {
    const map = fakeMap();
    const adapter = new MapLibreTerraDrawAdapter({ map: map as never });
    adapter.register(callbacks());
    adapter.setSavedFeatures([
      { type: 'Feature', id: 'e1', geometry: { type: 'Point', coordinates: [18, 59] }, properties: { severity: 'info' } },
    ]);
    const saved = [...map.sources.entries()].find(([k]) => k !== TD_SOURCE_ID)!;
    expect((saved[1].data as { features: unknown[] }).features).toHaveLength(1);
  });

  it('unregister restores map panning and double-click zoom (stopped mid-drag)', () => {
    const map = fakeMap();
    const adapter = new MapLibreTerraDrawAdapter({ map: map as never });
    adapter.register(callbacks());
    adapter.setDraggability(false);
    adapter.setDoubleClickToZoom(false);
    map.dragPan.enable.mockClear();
    map.doubleClickZoom.enable.mockClear();
    adapter.unregister();
    expect(map.dragPan.enable).toHaveBeenCalled();
    expect(map.doubleClickZoom.enable).toHaveBeenCalled();
  });

  it('unregister removes every source and layer the adapter added (saved features too)', () => {
    const map = fakeMap();
    const adapter = new MapLibreTerraDrawAdapter({ map: map as never });
    adapter.register(callbacks());
    adapter.setSavedFeatures([
      { type: 'Feature', id: 'e1', geometry: { type: 'Point', coordinates: [18, 59] }, properties: {} },
    ]);
    expect(map.sources.size).toBe(2);
    adapter.unregister();
    expect(map.sources.size).toBe(0);
    expect(map.layers.size).toBe(0);
  });
});
