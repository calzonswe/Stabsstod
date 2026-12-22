// MapDraw — plan.md §5.7 / M30 (drawing made to work in D6)
//
// Drawing (point, line, polygon, circle) and editing (select, drag shape,
// drag/insert/delete corners, resize circle) with terra-draw on top of the
// MapLibre map, through our own adapter (map/MapLibreAdapter.ts).
//
// How saved features and terra-draw share the map (D6 decision, see
// docs/decisions.md):
//   - Saved map_feature records are drawn from a plain MapLibre GeoJSON
//     source ("saved layer"). terra-draw does not hold them.
//   - terra-draw only holds (a) the shape being drawn right now and (b) the
//     ONE saved feature the user is editing. A click on a saved feature in
//     select mode opens its panel; if the user may edit it, a copy is moved
//     into terra-draw (and hidden from the saved layer) so it can be dragged.
//   - Records arriving from sync therefore never fight with terra-draw's own
//     store; the only feature that can change under the user is the one in
//     the panel, and that follows the D5 rule: the new version's parents are
//     the heads when editing started, so a version that arrived meanwhile
//     becomes a visible conflict instead of being silently replaced.
//
// Saving: a finished drawing opens the "new feature" panel (name required),
// "Save feature" writes the record. Shape edits are kept in the edit panel
// and written together with the properties on "Save" (one version per edit
// session; "Cancel" restores the saved shape). Circles are stored as their
// polygon plus `circle: {center, radiusM}` (plan.md §5.7).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  TerraDraw,
  TerraDrawCircleMode,
  TerraDrawLineStringMode,
  TerraDrawPointMode,
  TerraDrawPolygonMode,
  TerraDrawSelectMode,
} from 'terra-draw';
import {
  MapLibreTerraDrawAdapter,
  SAVED_LAYER_IDS,
  SEVERITY_PAINT,
  type GeoJSONFeature,
  type GeoJSONGeometry,
  type MapInstance,
  type TdFeature,
} from '../map/MapLibreAdapter.js';
import { circleFromRing } from '../map/circle.js';
import { useMapFeatures } from '../hooks/useMapFeatures.js';
import type { LocalStore } from '../localStore.js';
import type { Actor, MapFeaturePayload, RecordEnvelope } from '@stabsstod/shared';
import { useEntityVersions } from '../hooks/useEntityVersions.js';
import { resolvePermissions } from '../entityPermissions.js';
import { canEditEntity, canRetractEntity, entityOf, useWriteTarget } from '../writeContext.js';
import { FunctionPicker, WriteHint } from './WriteControls.js';
import { withConflictedRetractions } from '../conflictVisibility.js';
import { Dialog } from './Dialog.js';
import { RetractDialog } from './Retracted.js';
import { EntityActions } from './EntityActions.js';
import { ErrorNotice } from './ErrorNotice.js';

const MAP_FEATURE_TYPES = ['map_feature'] as const;

interface MapDrawProps {
  map: MapInstance | null;
  store: LocalStore | null;
  incidentId: string;
  authorId: string;
  /** Incident membership of the signed-in user; gates drawing, editing,
   *  retracting (B11) and conflict resolution (B9). */
  actor?: Actor | null;
  /** Incident status: a closed incident is read-only (plan.md §7 / M36). */
  incidentStatus?: string;
  /** Incident functions (names for the function picker). */
  functions?: { id: string; name: string }[];
}

/** terra-draw mode names (the `mode` property of each mode class). */
type ModeName = 'select' | 'point' | 'linestring' | 'polygon' | 'circle';

// Display labels come from i18n (map.mode.*) — keyed by `id`.
const DRAW_MODES: Array<{ id: string; mode: ModeName; icon: string }> = [
  { id: 'select', mode: 'select', icon: '👆' },
  { id: 'point', mode: 'point', icon: '📍' },
  { id: 'line', mode: 'linestring', icon: '➖' },
  { id: 'polygon', mode: 'polygon', icon: '⬡' },
  { id: 'circle', mode: 'circle', icon: '🔵' },
];

const LAYERS: Array<{ id: string }> = [{ id: 'situation' }, { id: 'operations' }, { id: 'logistics' }];
const SEVERITIES: Array<{ id: string }> = [{ id: 'info' }, { id: 'warning' }, { id: 'severe' }];
const VALIDITIES: Array<{ id: string }> = [{ id: 'now' }, { id: 'forecast' }, { id: 'planning' }];

type Geometry = MapFeaturePayload['geometry'];
type CircleProps = NonNullable<MapFeaturePayload['circle']>;

/** A shape plus, for circles, the exact centre/radius. */
interface Shape {
  geometry: Geometry;
  circle?: CircleProps;
}

/** The shape of a terra-draw feature, ready to store. */
export function shapeOf(feature: TdFeature): Shape {
  const geometry = {
    type: feature.geometry.type,
    coordinates: feature.geometry.coordinates,
  } as Geometry;
  if (feature.properties?.mode === 'circle' && feature.geometry.type === 'Polygon') {
    const ring = (feature.geometry.coordinates as number[][][])[0] ?? [];
    return { geometry, circle: circleFromRing(ring) };
  }
  return { geometry };
}

/** terra-draw mode a saved shape is edited with (null = not editable there). */
function editModeFor(payload: MapFeaturePayload): ModeName | null {
  switch (payload.geometry.type) {
    case 'Point':
      return 'point';
    case 'LineString':
      return 'linestring';
    case 'Polygon':
      return payload.circle ? 'circle' : 'polygon';
    default:
      return null; // Multi* (e.g. a place-search area): properties only
  }
}

function payloadToFeature(entityId: string, payload: MapFeaturePayload): GeoJSONFeature {
  return {
    type: 'Feature',
    id: entityId,
    geometry: payload.geometry as GeoJSONGeometry,
    properties: {
      label: payload.label,
      layer: payload.layer,
      severity: payload.severity,
      validity: payload.validity,
      _entityId: entityId,
    },
  };
}

/** Severity colour for features inside terra-draw (drawn or being edited). */
function severityColor(feature: TdFeature): `#${string}` {
  const sev = feature.properties?.severity;
  return (typeof sev === 'string' && SEVERITY_PAINT[sev] ? SEVERITY_PAINT[sev] : '#6366f1') as `#${string}`;
}

/** Create the terra-draw instance with our modes (exported for tests). */
export function createDraw(adapter: MapLibreTerraDrawAdapter): TerraDraw {
  const editable = {
    feature: {
      draggable: true,
      coordinates: { draggable: true, midpoints: true, deletable: true },
    },
  };
  return new TerraDraw({
    adapter,
    // Saved features keep their entity id inside terra-draw while edited;
    // entity ids are not always UUIDs (e.g. fixed per-incident ids), so any
    // non-empty string is accepted. New drawings get a random UUID.
    idStrategy: {
      isValidId: (id: string | number) => typeof id === 'string' && id.length > 0,
      getId: () => crypto.randomUUID(),
    },
    modes: [
      new TerraDrawSelectMode({
        // No Delete/Backspace key: removing a saved feature is a retraction
        // with a reason (list ×), never a key press on the map.
        keyEvents: { deselect: 'Escape', delete: null, rotate: null, scale: null },
        flags: {
          point: { feature: { draggable: true } },
          linestring: editable,
          polygon: editable,
          circle: {
            feature: { draggable: true, coordinates: { resizable: 'center-fixed' } },
          },
        },
      }),
      new TerraDrawPointMode({
        styles: { pointColor: severityColor, pointWidth: 7, pointOutlineColor: '#ffffff', pointOutlineWidth: 2 },
      }),
      new TerraDrawLineStringMode({ styles: { lineStringColor: severityColor, lineStringWidth: 3 } }),
      new TerraDrawPolygonMode({
        styles: { fillColor: severityColor, fillOpacity: 0.3, outlineColor: severityColor, outlineWidth: 2 },
      }),
      new TerraDrawCircleMode({
        styles: { fillColor: severityColor, fillOpacity: 0.3, outlineColor: severityColor, outlineWidth: 2 },
      }),
    ],
  });
}

interface MapFeatureForm {
  label: string;
  layer: MapFeaturePayload['layer'];
  severity: MapFeaturePayload['severity'];
  validity: MapFeaturePayload['validity'];
  description: string;
}

/** A drawing that is finished but not yet saved (lives in terra-draw). */
interface Pending extends Shape {
  tdId: string;
}

/** The saved feature open in the edit panel. */
interface Editing {
  entityId: string;
  /** Heads when editing started — the new version's parents (D5 F1). */
  base: string[];
  /** True when a copy is inside terra-draw (shape can be dragged). */
  inDraw: boolean;
  /** The edited shape, once the user changed it. */
  shape: Shape | null;
}

export default function MapDraw(props: MapDrawProps) {
  const { t } = useTranslation();
  const { map, store, incidentId, authorId, actor = null, incidentStatus, functions } = props;
  // B11: a new feature's functionId is one the server accepts for this user
  // (own function; chief/deputy also the whole incident; picker if several).
  const target = useWriteTarget(actor, 'map_feature', incidentStatus);
  const functionId = target.functionId;
  const { features, loading, error, createFeature, updateFeature, retractFeature, refresh } =
    useMapFeatures(store, incidentId, authorId);
  // B9: heads/history for the feature popup's conflict badge + versions.
  // Resolving keeps one whole version (geometry included) — no field merge.
  const versions = useEntityVersions(store, incidentId, MAP_FEATURE_TYPES);
  // Retracted features are not drawn — unless the retraction is in conflict
  // (B9): then the newest put version is shown so the conflict is reachable.
  const shownFeatures = useMemo(
    () => withConflictedRetractions(features, (id) => versions.get(id)),
    [features, versions],
  );
  const fieldLabels = useMemo(
    () => ({
      label: t('map.label'),
      layer: t('map.layer'),
      severity: t('map.severity'),
      validity: t('map.validity'),
      description: t('map.description'),
      'geometry.type': t('map.field.geometryType'),
      'geometry.coordinates': t('map.field.coordinates'),
      situationSnapshotId: t('map.field.situationSnapshot'),
      circle: t('map.field.circle'),
      'circle.center': t('map.field.circle'),
      'circle.radiusM': t('map.field.circle'),
    }),
    [t],
  );

  const tdRef = useRef<TerraDraw | null>(null);
  const adapterRef = useRef<MapLibreTerraDrawAdapter | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [activeMode, setActiveMode] = useState<ModeName>('select');
  const [drawError, setDrawError] = useState('');
  const [form, setForm] = useState<MapFeatureForm>({
    label: '',
    layer: 'situation',
    severity: 'info',
    validity: 'now',
    description: '',
  });

  // Latest state for terra-draw's event callbacks (registered once).
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const activeModeRef = useRef(activeMode);
  activeModeRef.current = activeMode;

  // Layer visibility (filters both the map render and the feature list).
  const [visibleLayers, setVisibleLayers] = useState<Set<string>>(() => new Set(LAYERS.map((l) => l.id)));
  const toggleLayer = (id: string) => {
    setVisibleLayers((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Retract dialog state (shared RetractDialog, D5).
  const [retractFor, setRetractFor] = useState<string | null>(null);
  // "Discard unsaved shape?" — the action to run once the user confirms.
  const [discardAction, setDiscardAction] = useState<(() => void) | null>(null);
  // True when the unsaved work is a new drawing (vs. an edit of a saved shape).
  const [discardIsNew, setDiscardIsNew] = useState(false);

  /** Remove a feature from terra-draw if it is there (never throws). */
  const dropFromDraw = useCallback((id: string) => {
    const td = tdRef.current;
    if (!td) return;
    try {
      if (td.hasFeature(id)) td.removeFeatures([id]);
    } catch (err) {
      console.error('map draw: could not remove feature from terra-draw', id, err);
    }
  }, []);

  // ------------------------------------------------------------------
  // terra-draw lifecycle: created once per map.
  // ------------------------------------------------------------------

  useEffect(() => {
    if (!map) return;
    let td: TerraDraw;
    try {
      const adapter = new MapLibreTerraDrawAdapter({ map });
      td = createDraw(adapter);
      td.start();
      td.setMode('select');
      adapterRef.current = adapter;
      tdRef.current = td;
    } catch (err) {
      console.error('map draw: terra-draw could not start', err);
      setDrawError(err instanceof Error ? err.message : String(err));
      return;
    }

    const onFinish = (id: string | number, ctx: { mode: string; action: string }) => {
      const feature = td.getSnapshotFeature(id) as TdFeature | undefined;
      if (!feature) return;
      const fid = String(id);
      const shape = shapeOf(feature);
      if (ctx.action === 'draw') {
        // A new drawing. Only one unsaved drawing at a time.
        const prev = pendingRef.current;
        if (prev && prev.tdId !== fid) dropFromDraw(prev.tdId);
        const ed = editingRef.current;
        if (ed?.inDraw) dropFromDraw(ed.entityId);
        setEditing(null);
        setPending({ tdId: fid, ...shape });
        setForm((f) => ({ ...f, label: '', description: '' }));
        // Back to select with the new shape selected: it can be adjusted
        // before saving, and a further map click cannot start a second
        // drawing that would replace it. Deferred: terra-draw is still
        // inside its own finish handling here.
        setTimeout(() => {
          if (tdRef.current !== td) return;
          try {
            td.setMode('select');
            if (td.hasFeature(fid)) td.selectFeature(fid);
          } catch (err) {
            console.error('map draw: could not select the new drawing', fid, err);
          }
          setActiveMode('select');
        }, 0);
        return;
      }
      // An edit in select mode (drag, corner moved/added/deleted, resize).
      if (pendingRef.current?.tdId === fid) {
        setPending({ tdId: fid, ...shape });
      } else if (editingRef.current?.entityId === fid) {
        setEditing((e) => (e && e.entityId === fid ? { ...e, shape } : e));
      }
    };
    td.on('finish', onFinish);

    return () => {
      try {
        td.off('finish', onFinish);
        td.stop();
      } catch (err) {
        // The map may already be removed (tab switch); nothing left to clean.
        console.warn('map draw: terra-draw stop failed', err);
      }
      tdRef.current = null;
      adapterRef.current = null;
    };
  }, [map, dropFromDraw]);

  // ------------------------------------------------------------------
  // Saved features → saved layer (minus the one inside terra-draw).
  // ------------------------------------------------------------------

  const visibleFeatures = useMemo(
    () =>
      shownFeatures.filter(
        (fv) => fv.current && visibleLayers.has((fv.current.payload as MapFeaturePayload).layer),
      ),
    [shownFeatures, visibleLayers],
  );

  const hiddenId = editing?.inDraw ? editing.entityId : null;
  useEffect(() => {
    const adapter = adapterRef.current;
    if (!adapter) return;
    adapter.setSavedFeatures(
      visibleFeatures
        .filter((fv) => fv.entityId !== hiddenId)
        .map((fv) => payloadToFeature(fv.entityId, fv.current!.payload as MapFeaturePayload)),
    );
  }, [visibleFeatures, hiddenId, map]);

  // The edited feature disappeared (retracted elsewhere): close its panel.
  useEffect(() => {
    if (editing && !loading && !shownFeatures.some((fv) => fv.entityId === editing.entityId)) {
      if (editing.inDraw) dropFromDraw(editing.entityId);
      setEditing(null);
    }
  }, [editing, shownFeatures, loading, dropFromDraw]);

  // ------------------------------------------------------------------
  // Open / close the edit panel
  // ------------------------------------------------------------------

  const entityFor = useCallback(
    (fv: { entityId: string; current: RecordEnvelope | null }) => versions.get(fv.entityId) ?? entityOf(fv),
    [versions],
  );

  const closeEditing = useCallback(() => {
    const ed = editingRef.current;
    if (ed?.inDraw) dropFromDraw(ed.entityId);
    setEditing(null);
  }, [dropFromDraw]);

  const openFeature = useCallback(
    (entityId: string) => {
      const fv = shownFeatures.find((f) => f.entityId === entityId);
      const payload = fv?.current?.payload as MapFeaturePayload | undefined;
      if (!fv || !payload) return;
      // Leave whatever was open before.
      const prevPending = pendingRef.current;
      if (prevPending) dropFromDraw(prevPending.tdId);
      setPending(null);
      const prev = editingRef.current;
      if (prev?.inDraw && prev.entityId !== entityId) dropFromDraw(prev.entityId);

      const mayEdit = canEditEntity(actor, 'map_feature', entityFor(fv), undefined, incidentStatus);
      const mode = editModeFor(payload);
      let inDraw = false;
      const td = tdRef.current;
      if (mayEdit && mode && td) {
        try {
          if (td.hasFeature(entityId)) td.removeFeatures([entityId]);
          const properties: Record<string, string | number> = { mode, severity: payload.severity };
          if (payload.circle) properties.radiusKilometers = payload.circle.radiusM / 1000;
          const [result] = td.addFeatures([
            {
              type: 'Feature',
              id: entityId,
              geometry: payload.geometry as TdFeature['geometry'],
              properties,
            },
          ]);
          if (result?.valid) {
            td.selectFeature(entityId);
            inDraw = true;
          } else {
            console.warn('map draw: saved shape cannot be edited', entityId, result?.reason);
          }
        } catch (err) {
          console.error('map draw: could not load feature for editing', entityId, err);
        }
      }
      setActiveMode('select');
      setEditing({ entityId, base: fv.headIds, inDraw, shape: null });
      setForm({
        label: payload.label,
        layer: payload.layer,
        severity: payload.severity,
        validity: payload.validity,
        description: payload.description ?? '',
      });
    },
    [shownFeatures, actor, entityFor, incidentStatus, dropFromDraw],
  );

  // ------------------------------------------------------------------
  // Unsaved work is never dropped without asking (D6 fix round 1): an
  // unsaved drawing, or a changed shape in the edit panel.
  // ------------------------------------------------------------------

  /** Run `action` now, or after the user confirms discarding unsaved work. */
  const confirmDiscard = useCallback((action: () => void) => {
    if (pendingRef.current || editingRef.current?.shape) {
      setDiscardIsNew(!!pendingRef.current);
      setDiscardAction(() => action);
    }
    else action();
  }, []);

  /** Drop the unsaved drawing (out of terra-draw) and close the edit panel. */
  const discardWork = useCallback(() => {
    const p = pendingRef.current;
    if (p) dropFromDraw(p.tdId);
    setPending(null);
    closeEditing();
  }, [dropFromDraw, closeEditing]);

  const requestOpen = useCallback(
    (entityId: string) =>
      confirmDiscard(() => {
        discardWork();
        openFeature(entityId);
      }),
    [confirmDiscard, discardWork, openFeature],
  );

  // Select mode: a click on a saved feature opens it.
  const requestOpenRef = useRef(requestOpen);
  requestOpenRef.current = requestOpen;
  useEffect(() => {
    if (!map) return;
    const m = map as unknown as {
      on(ev: 'click', h: (e: ClickEvent) => void): void;
      off(ev: 'click', h: (e: ClickEvent) => void): void;
      queryRenderedFeatures?: (p: unknown, o: { layers: string[] }) => { properties?: Record<string, unknown> }[];
    };
    type ClickEvent = { point: unknown; lngLat: { lng: number; lat: number } };
    const handler = (e: ClickEvent) => {
      if (activeModeRef.current !== 'select' || !m.queryRenderedFeatures) return;
      const td = tdRef.current;
      // A click on a shape inside terra-draw (the unsaved drawing or the
      // feature being edited) belongs to terra-draw.
      try {
        if (td && (td.getFeaturesAtLngLat(e.lngLat) as TdFeature[]).length > 0) return;
      } catch (err) {
        console.warn('map draw: terra-draw lookup failed', err);
      }
      let hits: { properties?: Record<string, unknown> }[] = [];
      try {
        hits = m.queryRenderedFeatures(e.point, { layers: SAVED_LAYER_IDS });
      } catch (err) {
        console.warn('map draw: feature lookup failed', err);
      }
      const id = hits.find((h) => typeof h.properties?._entityId === 'string')?.properties?._entityId;
      if (typeof id === 'string') requestOpenRef.current(id);
    };
    m.on('click', handler);
    return () => m.off('click', handler);
  }, [map]);

  // ------------------------------------------------------------------
  // Save / cancel / retract
  // ------------------------------------------------------------------

  const [saving, setSaving] = useState(false);

  const saveNewFeature = useCallback(async () => {
    if (!pending || !target.canWrite || !form.label.trim()) return;
    const draft: MapFeaturePayload = {
      label: form.label.trim(),
      layer: form.layer,
      geometry: pending.geometry,
      severity: form.severity,
      validity: form.validity,
      description: form.description.trim() || undefined,
      ...(pending.circle ? { circle: pending.circle } : {}),
    };
    setSaving(true);
    try {
      const id = await createFeature(draft, functionId);
      if (id) {
        dropFromDraw(pending.tdId);
        setPending(null);
      }
    } finally {
      setSaving(false);
    }
  }, [createFeature, functionId, form, pending, target.canWrite, dropFromDraw]);

  const cancelNew = useCallback(() => {
    if (pending) dropFromDraw(pending.tdId);
    setPending(null);
  }, [pending, dropFromDraw]);

  const saveEditedFeature = useCallback(async () => {
    if (!editing) return;
    const shape = editing.shape;
    setSaving(true);
    try {
      const id = await updateFeature(
        editing.entityId,
        (payload) => {
          const next: MapFeaturePayload = {
            ...payload,
            label: form.label.trim() || payload.label,
            layer: form.layer,
            severity: form.severity,
            validity: form.validity,
            description: form.description.trim() || undefined,
          };
          if (shape) {
            next.geometry = shape.geometry;
            if (shape.circle) next.circle = shape.circle;
            else delete next.circle;
          }
          return next;
        },
        editing.base,
      );
      if (id) closeEditing();
    } finally {
      setSaving(false);
    }
  }, [updateFeature, form, editing, closeEditing]);


  // ------------------------------------------------------------------
  // Mode switching
  // ------------------------------------------------------------------

  const applyMode = useCallback((mode: ModeName) => {
    const td = tdRef.current;
    if (!td) return;
    try {
      td.setMode(mode);
      setActiveMode(mode);
    } catch (err) {
      console.error('map draw: could not switch mode', mode, err);
    }
  }, []);

  const setMode = useCallback(
    (mode: ModeName) => {
      // "Välj" keeps everything (an unsaved drawing can be adjusted there).
      if (mode === 'select') {
        applyMode(mode);
        return;
      }
      // A drawing tool leaves the edit panel and any unsaved drawing —
      // after asking, when there is unsaved work.
      confirmDiscard(() => {
        discardWork();
        applyMode(mode);
      });
    },
    [applyMode, confirmDiscard, discardWork],
  );

  // ------------------------------------------------------------------
  // Render
  // ------------------------------------------------------------------

  const editingEntityId = editing?.entityId ?? null;
  const editingEntity = editingEntityId ? versions.get(editingEntityId) : undefined;
  const editingView = editingEntityId ? shownFeatures.find((fv) => fv.entityId === editingEntityId) : undefined;
  const canSaveEdit =
    !!editingView && canEditEntity(actor, 'map_feature', entityFor(editingView), undefined, incidentStatus);
  const newerArrived =
    !!editing && !!editingView && editingView.headIds.slice().sort().join(',') !== editing.base.slice().sort().join(',');
  const modeHint =
    pending || editing ? null : activeMode === 'select' ? null : t(`map.hint.${DRAW_MODES.find((m) => m.mode === activeMode)!.id}`);

  if (!map) return null;

  return (
    <div className="pointer-events-none absolute inset-0">
      {/* Drawing toolbar (left, below the place-search box) */}
      <div className="absolute top-16 left-3 z-20 flex flex-col items-start gap-1">
        <div className="pointer-events-auto flex gap-1 bg-white/90 backdrop-blur rounded-lg shadow-md p-1 border border-slate-200">
          {/* Drawing modes only for users who may write a feature (B11). */}
          {DRAW_MODES.filter((m) => target.canWrite || m.mode === 'select').map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.mode)}
              aria-pressed={activeMode === m.mode}
              className={`w-8 h-8 rounded flex items-center justify-center text-sm transition ${
                activeMode === m.mode
                  ? 'bg-indigo-600 text-white ring-2 ring-indigo-300'
                  : 'bg-white text-slate-600 hover:bg-slate-100'
              }`}
              title={t(`map.mode.${m.id}`)}
              aria-label={t(`map.mode.${m.id}`)}
            >
              {m.icon}
            </button>
          ))}
        </div>
        {!target.canWrite && (
          <div className="pointer-events-auto w-48">
            <WriteHint reason={target.blockReason} />
          </div>
        )}
        {modeHint && (
          <div data-testid="map-mode-hint" className="pointer-events-auto w-48 rounded bg-white/90 px-2 py-1 text-xs text-slate-700 shadow">
            {modeHint}
          </div>
        )}
        {drawError && (
          <div className="pointer-events-auto w-48">
            <ErrorNotice message={t('map.drawUnavailable')} compact />
          </div>
        )}
      </div>

      {/* Feature properties form (left, below the toolbar; scrolls) */}
      {((pending && target.canWrite) || editing) && (
        <div
          data-testid="map-feature-panel"
          className="pointer-events-auto absolute top-28 bottom-3 left-3 z-20 w-80 overflow-y-auto bg-white rounded-lg shadow-xl border border-slate-200 p-4 flex flex-col gap-3"
        >
          {editing ? (
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">{t('map.editFeature')}</h3>
              {editingEntity && (
                <EntityActions
                  entity={editingEntity}
                  fieldLabels={fieldLabels}
                  {...resolvePermissions(actor, editingEntity, { incidentStatus })}
                  store={store}
                  actorUserId={authorId}
                  onResolved={closeEditing}
                />
              )}
            </div>
          ) : (
            <>
              <h3 className="text-sm font-semibold">{t('map.newFeature')}</h3>
              <FunctionPicker
                options={target.options}
                value={target.functionId}
                onChange={target.setFunctionId}
                functions={functions}
              />
            </>
          )}
          {newerArrived && (
            <p className="rounded bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800" role="status">
              {t('editor.newerVersion')}
            </p>
          )}
          {editing?.inDraw && (
            <p className="text-xs text-slate-500">
              {editing.shape ? t('map.shapeChanged') : t('map.hint.edit')}
            </p>
          )}
          <div className="flex flex-col gap-2">
            <label className="text-xs font-medium text-slate-600">{t('map.label')}</label>
            <input
              value={form.label}
              onChange={(e) => setForm({ ...form, label: e.target.value })}
              aria-label={t('map.label')}
              className="rounded border border-slate-200 px-2 py-1 text-sm"
            />
            <label className="text-xs font-medium text-slate-600">{t('map.layer')}</label>
            <select
              value={form.layer}
              onChange={(e) => setForm({ ...form, layer: e.target.value as MapFeaturePayload['layer'] })}
              aria-label={t('map.layer')}
              className="rounded border border-slate-200 px-2 py-1 text-sm"
            >
              {LAYERS.map((l) => (
                <option key={l.id} value={l.id}>
                  {t(`map.layer.${l.id}`)}
                </option>
              ))}
            </select>
            <label className="text-xs font-medium text-slate-600">{t('map.severity')}</label>
            <select
              value={form.severity}
              onChange={(e) => setForm({ ...form, severity: e.target.value as MapFeaturePayload['severity'] })}
              aria-label={t('map.severity')}
              className="rounded border border-slate-200 px-2 py-1 text-sm"
            >
              {SEVERITIES.map((s) => (
                <option key={s.id} value={s.id}>
                  {t(`map.severity.${s.id}`)}
                </option>
              ))}
            </select>
            <label className="text-xs font-medium text-slate-600">{t('map.validity')}</label>
            <select
              value={form.validity}
              onChange={(e) => setForm({ ...form, validity: e.target.value as MapFeaturePayload['validity'] })}
              aria-label={t('map.validity')}
              className="rounded border border-slate-200 px-2 py-1 text-sm"
            >
              {VALIDITIES.map((v) => (
                <option key={v.id} value={v.id}>
                  {t(`map.validity.${v.id}`)}
                </option>
              ))}
            </select>
            <label className="text-xs font-medium text-slate-600">{t('map.description')}</label>
            <input
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              aria-label={t('map.description')}
              className="rounded border border-slate-200 px-2 py-1 text-sm"
            />
          </div>
          {/* Stays in view while the fields above scroll. */}
          <div className="sticky -bottom-4 -mx-4 -mb-4 flex justify-end gap-2 border-t border-slate-200 bg-white px-4 py-3">
            <button
              type="button"
              onClick={() => {
                if (editing) closeEditing();
                else cancelNew();
              }}
              className="text-sm text-slate-500 hover:text-slate-700"
            >
              {t('map.form.cancel')}
            </button>
            {editing ? (
              canSaveEdit && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void saveEditedFeature()}
                  className="rounded bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {t('map.form.save')}
                </button>
              )
            ) : (
              <button
                type="button"
                disabled={!form.label.trim() || saving}
                onClick={() => void saveNewFeature()}
                className="rounded bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {t('map.form.saveFeature')}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Feature list / layer toggles (bottom-right) */}
      <div className="pointer-events-auto absolute bottom-3 right-3 z-20 w-64 bg-white/90 backdrop-blur rounded-lg shadow-xl border border-slate-200 p-3 overflow-hidden">
        <h3 className="text-xs font-semibold text-slate-600 mb-2">{t('map.features')}</h3>
        <fieldset className="mb-2">
          <legend className="text-xs font-medium text-slate-500 mb-1">{t('map.layers.title')}</legend>
          <div className="flex items-center gap-2 text-xs">
            {LAYERS.map((l) => (
              <label key={l.id} className="flex items-center gap-1 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={visibleLayers.has(l.id)}
                  onChange={() => toggleLayer(l.id)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                {t(`map.layer.${l.id}`)}
              </label>
            ))}
          </div>
        </fieldset>
        {loading ? (
          <div className="text-xs text-slate-500">{t('map.loading')}</div>
        ) : visibleFeatures.length === 0 ? (
          <div className="text-xs text-slate-500">{t('map.noFeatures')}</div>
        ) : (
          <ul className="max-h-40 overflow-y-auto text-xs space-y-1">
            {visibleFeatures.map((fv) => {
              const payload = fv.current?.payload as MapFeaturePayload | undefined;
              const color = payload ? SEVERITY_PAINT[payload.severity] : '#94a3b8';
              return (
                <li key={fv.entityId} className="flex items-center gap-2" data-testid={`map-feature-${fv.entityId}`}>
                  <div className="flex items-center gap-1 shrink-0">
                    <div className="w-3 h-3 rounded-full border border-slate-300" style={{ backgroundColor: color }} />
                    {/* Severity text: the dot alone is a colour-only cue. */}
                    <span className="text-[10px] text-slate-500">
                      {payload ? t(`map.severity.${payload.severity}`) : ''}
                    </span>
                  </div>
                  <span className="truncate w-full" title={payload?.label || ''}>
                    {payload?.label || t('map.unnamed')}
                  </span>
                  {fv.conflict && (
                    // Compact marker; the badge, versions and resolve are in
                    // the feature's edit panel (✎).
                    <span
                      data-testid={`map-conflict-${fv.entityId}`}
                      className="shrink-0 px-1 rounded bg-amber-100 text-amber-700"
                      title={t('conflict.title')}
                    >
                      {t('conflict.title')}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => requestOpen(fv.entityId)}
                    className="ml-auto text-slate-500 hover:text-slate-700"
                    title={t('map.edit')}
                    aria-label={t('map.edit')}
                  >
                    ✎
                  </button>
                  {canRetractEntity(actor, 'map_feature', entityFor(fv), incidentStatus) && (
                    <button
                      type="button"
                      onClick={() => setRetractFor(fv.entityId)}
                      className="ml-1 text-red-500 hover:text-red-700"
                      title={t('map.retract')}
                      aria-label={t('map.retract')}
                    >
                      ×
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {error && <ErrorNotice message={error} onRetry={() => void refresh()} compact />}
      </div>

      {/* Retract dialog (shared, D5): stays open with an error on failure. */}
      {retractFor && (
        <div className="pointer-events-auto">
          <RetractDialog
            title={t('map.retract.title')}
            onConfirm={(reason) => retractFeature(retractFor, reason)}
            onClose={() => setRetractFor(null)}
          />
        </div>
      )}

      {/* Confirm before discarding unsaved shape work. */}
      {discardAction && (
        <div className="pointer-events-auto">
          <Dialog title={t('map.discard.title')} onClose={() => setDiscardAction(null)}>
            <div className="space-y-3">
              <p className="text-sm text-slate-700">{t('map.discard.body')}</p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDiscardAction(null)}
                  className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50"
                >
                  {t('map.discard.keep')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const action = discardAction;
                    setDiscardAction(null);
                    action();
                  }}
                  className="px-3 py-1.5 text-sm bg-red-600 text-white rounded hover:bg-red-700"
                >
                  {t(discardIsNew ? 'map.discard.confirmNew' : 'map.discard.confirm')}
                </button>
              </div>
            </div>
          </Dialog>
        </div>
      )}
    </div>
  );
}
