import type { SceneGraphLike } from '@repo/engine/scene';
import type { ViewportState } from '@repo/engine/geometry';
import {
  buildAllNodeTypes,
  buildAutoLayoutAndConstraints,
  buildComponentsAndInstances,
  buildEmptyCanvas,
  buildNestedRotatedClipped,
  buildOverlappingShapes,
  buildPathAndGradientEditing,
  buildPersistenceAndExport,
  buildRendererCanonicalEffects,
  buildRendererCanonicalTextImages,
  buildSelectionAndHandles,
  buildSingleRectangle,
  buildTextEditing,
} from './buildE2EFixture';

/**
 * The stable identity of every canonical E2E editor fixture. Adding an id here
 * forces a matching `FIXTURE_CATALOG` entry (the `Record` key set is checked
 * against this union at compile time — see `fixtureCatalog.test.ts`).
 */
export type E2EFixtureId =
  | 'empty-canvas'
  | 'single-rectangle'
  | 'all-node-types'
  | 'nested-rotated-clipped'
  | 'overlapping-shapes'
  | 'text-editing'
  | 'selection-and-handles'
  | 'path-and-gradient-editing'
  | 'components-and-instances'
  | 'auto-layout-and-constraints'
  | 'persistence-and-export'
  | 'renderer-canonical-effects'
  | 'renderer-canonical-text-images';

export interface E2EFixtureEntry {
  /** Stable fixture identity. */
  readonly id: E2EFixtureId;
  /**
   * User-facing launcher label. Rendered verbatim as the E2E-only button's
   * accessible name, so it is also the string the harness clicks by. Unique
   * across the catalog.
   */
  readonly label: string;
  /** Deterministic per-fixture workspace id (isolated IndexedDB store). */
  readonly workspaceId: string;
  /** Deterministic per-fixture workspace name. */
  readonly workspaceName: string;
  /** Expected initial viewport applied when the fixture opens. */
  readonly viewport: ViewportState;
  /**
   * Pure builder: mutates the given scene capability and nothing else. No time,
   * randomness, network, or platform branch — rebuilds byte-for-byte from a
   * reset id generator.
   */
  readonly build: (graph: SceneGraphLike) => void;
}

// A left pan of 360 world-units keeps content clear of the editor's left panel;
// exact framing per fixture is confirmed by the manual Step-4 browser pass.
const CLEAR_OF_LEFT_PANEL = 360;

export const FIXTURE_CATALOG: Record<E2EFixtureId, E2EFixtureEntry> = {
  'empty-canvas': {
    id: 'empty-canvas',
    label: 'Open E2E fixture: empty canvas',
    workspaceId: 'e2e-empty-canvas',
    workspaceName: 'E2E empty canvas',
    viewport: { x: 0, y: 0, scale: 1 },
    build: buildEmptyCanvas,
  },
  'single-rectangle': {
    id: 'single-rectangle',
    label: 'Open E2E fixture: single rectangle',
    workspaceId: 'e2e-single-rectangle',
    workspaceName: 'E2E single rectangle',
    viewport: { x: CLEAR_OF_LEFT_PANEL, y: 0, scale: 1 },
    build: buildSingleRectangle,
  },
  'all-node-types': {
    id: 'all-node-types',
    label: 'Open E2E fixture: all node types',
    workspaceId: 'e2e-all-node-types',
    workspaceName: 'E2E all node types',
    viewport: { x: CLEAR_OF_LEFT_PANEL, y: 60, scale: 0.7 },
    build: buildAllNodeTypes,
  },
  'nested-rotated-clipped': {
    id: 'nested-rotated-clipped',
    label: 'Open E2E fixture: nested rotated clipped',
    workspaceId: 'e2e-nested-rotated-clipped',
    workspaceName: 'E2E nested rotated clipped',
    viewport: { x: CLEAR_OF_LEFT_PANEL, y: 0, scale: 1 },
    build: buildNestedRotatedClipped,
  },
  'overlapping-shapes': {
    id: 'overlapping-shapes',
    label: 'Open E2E fixture: overlapping shapes',
    workspaceId: 'e2e-overlapping-shapes',
    workspaceName: 'E2E overlapping shapes',
    viewport: { x: CLEAR_OF_LEFT_PANEL, y: 0, scale: 1 },
    build: buildOverlappingShapes,
  },
  'text-editing': {
    id: 'text-editing',
    label: 'Open E2E fixture: text editing',
    workspaceId: 'e2e-text-editing',
    workspaceName: 'E2E text editing',
    viewport: { x: CLEAR_OF_LEFT_PANEL, y: 0, scale: 1 },
    build: buildTextEditing,
  },
  'selection-and-handles': {
    id: 'selection-and-handles',
    label: 'Open E2E fixture: selection and handles',
    workspaceId: 'e2e-selection-and-handles',
    workspaceName: 'E2E selection and handles',
    viewport: { x: CLEAR_OF_LEFT_PANEL, y: 0, scale: 1 },
    build: buildSelectionAndHandles,
  },
  'path-and-gradient-editing': {
    id: 'path-and-gradient-editing',
    label: 'Open E2E fixture: path and gradient editing',
    workspaceId: 'e2e-path-and-gradient-editing',
    workspaceName: 'E2E path and gradient editing',
    viewport: { x: CLEAR_OF_LEFT_PANEL, y: 0, scale: 1 },
    build: buildPathAndGradientEditing,
  },
  'components-and-instances': {
    id: 'components-and-instances',
    label: 'Open E2E fixture: components and instances',
    workspaceId: 'e2e-components-and-instances',
    workspaceName: 'E2E components and instances',
    viewport: { x: CLEAR_OF_LEFT_PANEL, y: 0, scale: 1 },
    build: buildComponentsAndInstances,
  },
  'auto-layout-and-constraints': {
    id: 'auto-layout-and-constraints',
    label: 'Open E2E fixture: auto layout and constraints',
    workspaceId: 'e2e-auto-layout-and-constraints',
    workspaceName: 'E2E auto layout and constraints',
    viewport: { x: CLEAR_OF_LEFT_PANEL, y: 0, scale: 1 },
    build: buildAutoLayoutAndConstraints,
  },
  'persistence-and-export': {
    id: 'persistence-and-export',
    label: 'Open E2E fixture: persistence and export',
    workspaceId: 'e2e-persistence-and-export',
    workspaceName: 'E2E persistence and export',
    viewport: { x: CLEAR_OF_LEFT_PANEL, y: 0, scale: 1 },
    build: buildPersistenceAndExport,
  },
  'renderer-canonical-effects': {
    id: 'renderer-canonical-effects',
    label: 'Open E2E fixture: renderer canonical effects',
    workspaceId: 'e2e-renderer-canonical-effects',
    workspaceName: 'E2E renderer canonical effects',
    viewport: { x: CLEAR_OF_LEFT_PANEL, y: 0, scale: 1 },
    build: buildRendererCanonicalEffects,
  },
  'renderer-canonical-text-images': {
    id: 'renderer-canonical-text-images',
    label: 'Open E2E fixture: renderer canonical text images',
    workspaceId: 'e2e-renderer-canonical-text-images',
    workspaceName: 'E2E renderer canonical text images',
    viewport: { x: CLEAR_OF_LEFT_PANEL, y: 0, scale: 1 },
    build: buildRendererCanonicalTextImages,
  },
};

/** The catalog entries in declaration order. */
export const FIXTURE_ENTRIES: readonly E2EFixtureEntry[] = Object.values(FIXTURE_CATALOG);
