// MapLibre adapter for terra-draw — plan.md §5.7 / M30 (rewritten in D6).
//
// terra-draw does the drawing logic (point, line, polygon, circle, select
// and edit); an "adapter" is the bridge between terra-draw and one map
// library. The official MapLibre adapter is a separate package that is not
// installed (no new dependencies), so this is our own, built on terra-draw's
// public `TerraDrawBaseAdapter`:
//
//   - the base class attaches pointer/keyboard listeners to the element
//     returned by getMapEventElement() — the MapLibre canvas — and turns them
//     into terra-draw click / move / drag events (this was the missing piece
//     before D6: nothing was forwarded, so only points could be drawn);
//   - this class projects coordinates through the map, toggles map panning
//     while a drag edits a shape, and renders terra-draw's features into one
//     MapLibre GeoJSON source with per-feature styling.
//
// Saved features (records from the local store) are NOT kept in terra-draw.
// They are drawn from a second, separate GeoJSON source (setSavedFeatures).
// Only the feature being drawn or edited lives in terra-draw — see MapDraw.

import { TerraDrawExtend } from 'terra-draw';
import MapLibreGLDefault from 'maplibre-gl';

const MapLibreGL = MapLibreGLDefault as unknown as typeof import('maplibre-gl').MapLibreGL; // eslint-disable-line @typescript-eslint/no-unused-vars

export type MapInstance = InstanceType<typeof MapLibreGL.Map>;

// Minimal GeoJSON types (no @types/geojson dependency).
export interface GeoJSONGeometry {
  type: string;
  coordinates: unknown;
}

export interface GeoJSONFeature<P = Record<string, unknown>> {
  type: 'Feature';
  id: string | number;
  geometry: GeoJSONGeometry;
  properties: P;
}

export interface GeoJSONFeatureCollection {
  type: 'FeatureCollection';
  features: GeoJSONFeature[];
}

/** Colours keyed to `MapFeatureSeverity`. */
export const SEVERITY_PAINT: Record<string, string> = {
  info: '#3b82f6', // blue
  warning: '#f59e0b', // amber
  severe: '#ef4444', // red
};

/** Source (and layer-id prefix) for features currently inside terra-draw. */
export const TD_SOURCE_ID = 'stabsstod-td';
/** Source (and layer-id prefix) for saved map_feature records. */
export const SAVED_SOURCE_ID = 'stabsstod-drawn-features';
/** Saved-feature layers that answer clicks (select a saved feature). */
export const SAVED_LAYER_IDS = [
  `${SAVED_SOURCE_ID}-layer-point`,
  `${SAVED_SOURCE_ID}-layer-linestring`,
  `${SAVED_SOURCE_ID}-layer-polygon-fill`,
  `${SAVED_SOURCE_ID}-layer-polygon-outline`,
];

// ---------------------------------------------------------------------------
// terra-draw types, mirrored from node_modules/terra-draw/dist/common.d.ts and
// common/base.adapter.d.ts (1.39). terra-draw ships "type": "module" with
// extensionless relative imports in its .d.ts files, which TypeScript's
// NodeNext resolution cannot follow — so its own types arrive as `any` here.
// These copies keep our code type-checked; the unit tests exercise the real
// base class at runtime.
// ---------------------------------------------------------------------------

export interface TdMouseEvent {
  lng: number;
  lat: number;
  containerX: number;
  containerY: number;
  button: 'neither' | 'left' | 'middle' | 'right';
  heldKeys: string[];
  isContextMenu: boolean;
}

export interface TdCallbacks {
  getState: () => string;
  onKeyUp: (event: unknown) => void;
  onKeyDown: (event: unknown) => void;
  onClick: (event: TdMouseEvent) => void;
  onMouseMove: (event: TdMouseEvent) => void;
  onDragStart: (event: TdMouseEvent, setMapDraggability: (enabled: boolean) => void) => void;
  onDrag: (event: TdMouseEvent, setMapDraggability: (enabled: boolean) => void) => void;
  onDragEnd: (event: TdMouseEvent, setMapDraggability: (enabled: boolean) => void) => void;
  onClear: () => void;
  onReady?(): void;
}

export interface TdFeature {
  type: 'Feature';
  id?: string | number;
  geometry: GeoJSONGeometry;
  properties: Record<string, unknown>;
}

export interface TdChanges {
  created: TdFeature[];
  updated: TdFeature[];
  unchanged: TdFeature[];
  deletedIds: (string | number)[];
}

export interface TdStyling {
  pointColor: string;
  pointWidth: number;
  pointOpacity?: number;
  pointOutlineColor: string;
  pointOutlineOpacity?: number;
  pointOutlineWidth: number;
  polygonFillColor: string;
  polygonFillOpacity: number;
  polygonOutlineColor: string;
  polygonOutlineOpacity?: number;
  polygonOutlineWidth: number;
  lineStringWidth: number;
  lineStringColor: string;
  lineStringOpacity?: number;
  zIndex: number;
}

export type TdStylingFunction = Record<string, (feature: TdFeature) => TdStyling>;

export type TdCursor = string;

interface BaseAdapterConfig {
  ignoreMismatchedPointerEvents?: boolean;
  coordinatePrecision?: number;
  minPixelDragDistanceDrawing?: number;
  minPixelDragDistance?: number;
  minPixelDragDistanceSelecting?: number;
}

/**
 * The parts of TerraDrawBaseAdapter we rely on (see base.adapter.d.ts; the
 * two underscore/getter members are `protected` there).
 */
interface BaseAdapterInstance {
  _currentModeCallbacks: TdCallbacks | undefined;
  getMapElementXYPosition(event: PointerEvent | MouseEvent): {
    containerX: number;
    containerY: number;
  };
  register(callbacks: TdCallbacks): void;
  unregister(): void;
  getCoordinatePrecision(): number;
}

const TerraDrawBaseAdapter = TerraDrawExtend.TerraDrawBaseAdapter as unknown as abstract new (
  config: BaseAdapterConfig,
) => BaseAdapterInstance;

/** The slice of the MapLibre Map API the adapter uses (fake-able in tests). */
interface MapLike {
  project(lngLat: { lng: number; lat: number }): { x: number; y: number };
  unproject(point: [number, number]): { lng: number; lat: number };
  getCanvas(): HTMLCanvasElement;
  dragPan: { enable(): void; disable(): void };
  doubleClickZoom: { enable(): void; disable(): void };
  getSource(id: string): unknown;
  addSource(id: string, source: unknown): void;
  removeSource(id: string): void;
  getLayer(id: string): unknown;
  addLayer(layer: unknown): void;
  removeLayer(id: string): void;
}

interface GeoJSONSourceLike {
  setData(data: GeoJSONFeatureCollection): void;
}


const SEVERITY_COLOR: unknown = [
  'match',
  ['get', 'severity'],
  'info',
  SEVERITY_PAINT.info,
  'warning',
  SEVERITY_PAINT.warning,
  'severe',
  SEVERITY_PAINT.severe,
  '#94a3b8',
];

const IS_POINT = ['==', ['geometry-type'], 'Point'];
const IS_LINE = ['==', ['geometry-type'], 'LineString'];
const IS_POLYGON = ['==', ['geometry-type'], 'Polygon'];

export class MapLibreTerraDrawAdapter extends TerraDrawBaseAdapter {
  private readonly map: MapLike;
  /** Features terra-draw has asked us to render, by id. */
  private readonly rendered = new Map<string | number, GeoJSONFeature>();
  private savedFeatures: GeoJSONFeature[] = [];

  constructor(opts: { map: MapInstance } & BaseAdapterConfig) {
    const { map, ...config } = opts;
    // 6 decimals ≈ 0.1 m — plenty for incident maps, keeps records small.
    super({ coordinatePrecision: 6, ...config });
    this.map = map as unknown as MapLike;
  }

  // ------------------------------------------------------------------
  // Projection and events
  // ------------------------------------------------------------------

  project(lng: number, lat: number): { x: number; y: number } {
    const p = this.map.project({ lng, lat });
    return { x: p.x, y: p.y };
  }

  unproject(x: number, y: number): { lng: number; lat: number } {
    const p = this.map.unproject([x, y]);
    return { lng: p.lng, lat: p.lat };
  }

  getLngLatFromEvent(event: PointerEvent | MouseEvent): { lng: number; lat: number } | null {
    const { containerX, containerY } = this.getMapElementXYPosition(event);
    try {
      return this.unproject(containerX, containerY);
    } catch {
      return null;
    }
  }

  /**
   * The canvas: MapLibre's pointer events target it, and the base adapter
   * only treats a pointerup as a click when its target is this element.
   */
  getMapEventElement(): HTMLElement {
    return this.map.getCanvas();
  }

  setCursor(cursor: TdCursor): void {
    this.map.getCanvas().style.cursor = cursor === 'unset' ? '' : cursor;
  }

  setDraggability(enabled: boolean): void {
    if (enabled) this.map.dragPan.enable();
    else this.map.dragPan.disable();
  }

  setDoubleClickToZoom(enabled: boolean): void {
    if (enabled) this.map.doubleClickZoom.enable();
    else this.map.doubleClickZoom.disable();
  }

  // ------------------------------------------------------------------
  // Lifecycle
  // ------------------------------------------------------------------

  override register(callbacks: TdCallbacks): void {
    super.register(callbacks); // attaches the canvas listeners
    this.ensureSavedLayers();
    this.ensureDrawLayers();
    this.applySaved();
    callbacks.onReady?.();
  }

  /**
   * Called by TerraDraw.stop() (MapDraw unmount). Besides detaching the
   * listeners (super), give the map back in a usable state even if it was
   * stopped mid-drag — panning and double-click zoom on — and remove the
   * saved-features source/layers too, so a remount starts clean.
   */
  override unregister(): void {
    super.unregister(); // removes listeners, then calls clear()
    try {
      this.map.dragPan.enable();
      this.map.doubleClickZoom.enable();
      for (const id of SAVED_LAYER_IDS) {
        if (this.map.getLayer(id)) this.map.removeLayer(id);
      }
      if (this.map.getSource(SAVED_SOURCE_ID)) this.map.removeSource(SAVED_SOURCE_ID);
    } catch (err) {
      // The map may already be removed (tab switch): nothing left to restore.
      console.warn('map adapter: cleanup after unregister failed', err);
    }
  }

  /** Removes what terra-draw drew (called by the base unregister and by TerraDraw.clear/stop). */
  clear(): void {
    // onClear empties terra-draw's store (which may call render once more),
    // so it runs before the layers are removed.
    this._currentModeCallbacks?.onClear();
    this.rendered.clear();
    for (const id of this.drawLayerIds()) {
      if (this.map.getLayer(id)) this.map.removeLayer(id);
    }
    if (this.map.getSource(TD_SOURCE_ID)) this.map.removeSource(TD_SOURCE_ID);
  }

  // ------------------------------------------------------------------
  // terra-draw rendering
  // ------------------------------------------------------------------

  render(changes: TdChanges, styling: TdStylingFunction): void {
    for (const id of changes.deletedIds) this.rendered.delete(id);
    for (const f of [...changes.created, ...changes.updated]) {
      const styled = this.styled(f, styling);
      if (styled) this.rendered.set(f.id as string | number, styled);
      else this.rendered.delete(f.id as string | number);
    }
    // Styling can depend on state (e.g. selection), so restyle the rest too.
    for (const f of changes.unchanged) {
      const styled = this.styled(f, styling);
      if (styled) this.rendered.set(f.id as string | number, styled);
    }
    this.ensureDrawLayers();
    const source = this.map.getSource(TD_SOURCE_ID) as GeoJSONSourceLike | undefined;
    source?.setData({ type: 'FeatureCollection', features: [...this.rendered.values()] });
  }

  private styled(f: TdFeature, styling: TdStylingFunction): GeoJSONFeature | null {
    const props = (f.properties ?? {}) as Record<string, unknown>;
    const mode = typeof props.mode === 'string' ? props.mode : '';
    const styleFn = styling[mode];
    if (!styleFn) return null;
    const s = styleFn(f);
    return {
      type: 'Feature',
      id: f.id as string | number,
      geometry: f.geometry as GeoJSONGeometry,
      properties: {
        ...props,
        pointColor: s.pointColor,
        pointWidth: s.pointWidth,
        pointOpacity: s.pointOpacity ?? 1,
        pointOutlineColor: s.pointOutlineColor,
        pointOutlineWidth: s.pointOutlineWidth,
        lineStringColor: s.lineStringColor,
        lineStringWidth: s.lineStringWidth,
        lineStringOpacity: s.lineStringOpacity ?? 1,
        polygonFillColor: s.polygonFillColor,
        polygonFillOpacity: s.polygonFillOpacity,
        polygonOutlineColor: s.polygonOutlineColor,
        polygonOutlineWidth: s.polygonOutlineWidth,
        polygonOutlineOpacity: s.polygonOutlineOpacity ?? 1,
        zIndex: s.zIndex,
      },
    };
  }

  private drawLayerIds(): string[] {
    return [
      `${TD_SOURCE_ID}-polygon-fill`,
      `${TD_SOURCE_ID}-polygon-outline`,
      `${TD_SOURCE_ID}-linestring`,
      `${TD_SOURCE_ID}-point`,
    ];
  }

  private ensureDrawLayers(): void {
    if (!this.map.getSource(TD_SOURCE_ID)) {
      this.map.addSource(TD_SOURCE_ID, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }
    const get = (k: string) => ['get', k];
    const layers = [
      {
        id: `${TD_SOURCE_ID}-polygon-fill`,
        type: 'fill',
        filter: IS_POLYGON,
        layout: { 'fill-sort-key': get('zIndex') },
        paint: { 'fill-color': get('polygonFillColor'), 'fill-opacity': get('polygonFillOpacity') },
      },
      {
        id: `${TD_SOURCE_ID}-polygon-outline`,
        type: 'line',
        filter: IS_POLYGON,
        layout: { 'line-sort-key': get('zIndex') },
        paint: {
          'line-color': get('polygonOutlineColor'),
          'line-width': get('polygonOutlineWidth'),
          'line-opacity': get('polygonOutlineOpacity'),
        },
      },
      {
        id: `${TD_SOURCE_ID}-linestring`,
        type: 'line',
        filter: IS_LINE,
        layout: { 'line-sort-key': get('zIndex') },
        paint: {
          'line-color': get('lineStringColor'),
          'line-width': get('lineStringWidth'),
          'line-opacity': get('lineStringOpacity'),
        },
      },
      {
        id: `${TD_SOURCE_ID}-point`,
        type: 'circle',
        filter: IS_POINT,
        layout: { 'circle-sort-key': get('zIndex') },
        paint: {
          'circle-color': get('pointColor'),
          'circle-radius': get('pointWidth'),
          'circle-opacity': get('pointOpacity'),
          'circle-stroke-color': get('pointOutlineColor'),
          'circle-stroke-width': get('pointOutlineWidth'),
        },
      },
    ];
    for (const layer of layers) {
      if (!this.map.getLayer(layer.id)) this.map.addLayer({ ...layer, source: TD_SOURCE_ID });
    }
  }

  // ------------------------------------------------------------------
  // Saved features (records) — drawn below terra-draw's layers
  // ------------------------------------------------------------------

  /** Replace the saved (record) features shown on the map. */
  setSavedFeatures(features: GeoJSONFeature[]): void {
    this.savedFeatures = features;
    this.ensureSavedLayers();
    this.applySaved();
  }

  private applySaved(): void {
    const source = this.map.getSource(SAVED_SOURCE_ID) as GeoJSONSourceLike | undefined;
    source?.setData({ type: 'FeatureCollection', features: this.savedFeatures });
  }

  private ensureSavedLayers(): void {
    if (!this.map.getSource(SAVED_SOURCE_ID)) {
      this.map.addSource(SAVED_SOURCE_ID, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }
    // Multi* geometries (e.g. a place-search area) use the same layers:
    // ['geometry-type'] reports "Polygon" for MultiPolygon too.
    const layers = [
      {
        id: `${SAVED_SOURCE_ID}-layer-polygon-fill`,
        type: 'fill',
        filter: IS_POLYGON,
        paint: { 'fill-color': SEVERITY_COLOR, 'fill-opacity': 0.35 },
      },
      {
        id: `${SAVED_SOURCE_ID}-layer-polygon-outline`,
        type: 'line',
        filter: IS_POLYGON,
        paint: { 'line-color': SEVERITY_COLOR, 'line-width': 2, 'line-opacity': 0.9 },
      },
      {
        id: `${SAVED_SOURCE_ID}-layer-linestring`,
        type: 'line',
        filter: IS_LINE,
        paint: { 'line-color': SEVERITY_COLOR, 'line-width': 3, 'line-opacity': 0.9 },
      },
      {
        id: `${SAVED_SOURCE_ID}-layer-point`,
        type: 'circle',
        filter: IS_POINT,
        paint: {
          'circle-radius': 6,
          'circle-color': SEVERITY_COLOR,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2,
          'circle-opacity': 0.9,
        },
      },
    ];
    // Insert below terra-draw's layers when those already exist, so the
    // shape being edited is always on top.
    const before = this.map.getLayer(`${TD_SOURCE_ID}-polygon-fill`)
      ? `${TD_SOURCE_ID}-polygon-fill`
      : undefined;
    for (const layer of layers) {
      if (this.map.getLayer(layer.id)) continue;
      const spec = { ...layer, source: SAVED_SOURCE_ID };
      if (before) (this.map.addLayer as (l: unknown, b?: string) => void)(spec, before);
      else this.map.addLayer(spec);
    }
  }
}
