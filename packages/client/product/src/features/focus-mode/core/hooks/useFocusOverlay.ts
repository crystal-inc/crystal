import { useCallback, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  getWorldTransform,
  mapAffinePoint,
  nodeWorldAffine,
  type ViewportState,
} from '@repo/engine/geometry';
import { nodeSceneTarget, type SceneGraphLike } from '@repo/engine/scene';
import { wheelToViewport } from '@repo/renderer';
import { useWindowEvent } from '@repo/shared/react';
import { isKey } from '@/shared/utils/keyboard';
import { isInputOwnedEvent } from '@repo/shared';
import { useCanvasPorts } from '@/features/editor/core/hooks/useCanvasState';
import { useSceneNode } from '@/features/editor/core/hooks/useCanvasSceneNodes';
import {
  useSceneGraph,
  useScenePageId,
} from '@/features/editor/core/hooks/useSelectedScene';
import { useEffectiveSceneRevision } from '@/features/editor/core/hooks/useEffectiveScene';
import { useSelectionActions } from '@/features/editor/core/hooks/useSelection';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useWorkspacePresence } from '@/features/editor/core/workspace/collaboration/useWorkspacePresence';
import { effectiveExportReader } from '@/features/editor/core/operations/effectiveExportReader';
import { zoomToNodes } from '@/features/editor/core/operations/viewport/zoomToNodes';
import type { CanvasViewStatePorts } from '@/features/editor/core/engine/canvasStateBinding';
import {
  FocusTwin,
  type FocusInspectOutline,
  type FocusInspectView,
} from '../../FocusTwin';
import { focusDevice, type FocusDeviceId } from '../focusDevices';
import {
  focusOverlayRect,
  twinPointToCanvas,
  type FocusOverlayRect,
} from '../focusOverlayRect';
import { useFocusModeStore } from '../stores/focusMode';
import type { FocusTwinReport } from '../stores/focusTwinReport';
import { useFocusMode } from './useFocusMode';
import { useFocusTwinReport } from './useFocusTwinReport';
import { useFocusKeyboardGuard } from './useFocusKeyboardGuard';

/** How far the Focus bar floats above the twin, and its minimum inset. */
const BAR_OFFSET_PX = 36;
const BAR_INSET_PX = 8;

type Point = { readonly x: number; readonly y: number };

export interface FocusBarPlacement {
  readonly at: Point;
  readonly box: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  } | null;
}

export interface FocusWheelInput {
  readonly deltaX: number;
  readonly deltaY: number;
  readonly deltaMode: number;
  readonly zoom: boolean;
  readonly horizontal: boolean;
  readonly clientX: number;
  readonly clientY: number;
}

/** One inspect outline mapped into the overlay's containing block. */
export interface FocusInspectShape {
  readonly key: string;
  readonly points: readonly Point[];
  readonly componentAccent: boolean;
}

/**
 * What inspect mode draws while the select modifier is held, in the same
 * containing block as the twin: the hovered and selected occurrences, and
 * the twin's own four corners the outlines are clipped to.
 */
export interface FocusInspectOverlay {
  readonly hover: FocusInspectShape | null;
  readonly selection: readonly FocusInspectShape[];
  readonly clip: readonly Point[];
}

export interface FocusOverlayModel {
  readonly state: {
    readonly frameId: string;
    readonly name: string;
    /** `null` while the frame is missing — the twin then exits on its next flush. */
    readonly rect: FocusOverlayRect | null;
    /**
     * The bar's placement, in the same containing block as `rect`: it wants its
     * top-left at `at`, and stays inside `box` (the visible canvas inset by
     * 8 px) on all four sides. `box` is `null` while the canvas is unmeasured;
     * `at` is then only kept off the top-left edges.
     */
    readonly bar: FocusBarPlacement | null;
    readonly positioning: 'absolute' | 'fixed';
    readonly device: FocusDeviceId;
    readonly customWidth: number | null;
    readonly report: FocusTwinReport;
    /** Inspect mode's outlines; `null` while the select modifier is up. */
    readonly inspect: FocusInspectOverlay | null;
    /**
     * Space — the canvas's pan modifier — is held, in the editor window or in
     * the twin. While it is, the twin lets presses through to the catcher
     * beneath it, so a drag that starts over the twin pans the canvas.
     */
    readonly panHold: boolean;
  };
  readonly actions: {
    exit(): void;
    setDevice(device: FocusDeviceId): void;
    setCustomWidth(width: number | null): void;
    selectNode(nodeId: string): void;
    viewport(): ViewportState;
    setViewport(next: Partial<ViewportState>): void;
    wheel(input: FocusWheelInput): void;
  };
  readonly meta: {
    /** Remount key of the twin iframe: one live twin per document, page, frame and device. */
    readonly twinKey: string;
    /** The iframe's ref callback; React 19 calls the returned cleanup. */
    readonly attachTwin: (
      element: HTMLIFrameElement | null,
    ) => (() => void) | undefined;
  };
}

/**
 * The containing block's canvas-local origin: a session root is the canvas
 * itself; without one the overlay is `fixed` to the window, whose origin sits
 * at minus the canvas's client offset.
 */
function containingOrigin(
  hasSession: boolean,
  originX: number,
  originY: number,
): Point {
  return hasSession ? { x: 0, y: 0 } : { x: -originX, y: -originY };
}

/** Where the bar goes: above the twin's top-left, inside the visible canvas. */
function barPlacement(
  rect: FocusOverlayRect,
  origin: Point,
  visible: { x: number; y: number; width: number; height: number },
): FocusBarPlacement {
  const want = {
    x: rect.left + origin.x,
    y: rect.top + origin.y - BAR_OFFSET_PX,
  };
  const width = visible.width - 2 * BAR_INSET_PX;
  const height = visible.height - 2 * BAR_INSET_PX;
  if (width <= 0 || height <= 0)
    return {
      box: null,
      at: {
        x: Math.max(BAR_INSET_PX, want.x) - origin.x,
        y: Math.max(BAR_INSET_PX, want.y) - origin.y,
      },
    };
  const left = visible.x + BAR_INSET_PX;
  const top = visible.y + BAR_INSET_PX;
  return {
    box: { left: left - origin.x, top: top - origin.y, width, height },
    at: { x: want.x - left, y: want.y - top },
  };
}

/** The rect over the frame as it is drawn (the effective scene), or `null` when it is gone. */
function computeRect(
  doc: WorkspaceDoc,
  graph: SceneGraphLike,
  frameId: string,
  device: FocusDeviceId,
  viewport: ViewportState,
  origin: Point,
  customWidth: number | null,
): FocusOverlayRect | null {
  const reader = effectiveExportReader(doc, graph);
  const node = reader.getNode(frameId);
  if (!node) return null;
  // The world TOP-LEFT corner, which `scale() rotate()` about `0 0` turns
  // around — not getWorldTransform's unrotated box position.
  const corner = mapAffinePoint(nodeWorldAffine(reader, frameId), {
    x: 0,
    y: 0,
  });
  return focusOverlayRect({
    frameWorld: {
      x: corner.x,
      y: corner.y,
      rotation: getWorldTransform(reader, frameId).rotation,
    },
    frameSize: {
      width: node.components.transform.width,
      height: node.components.transform.height,
    },
    device: focusDevice(device),
    customWidth,
    viewport,
    origin,
  });
}

/** Twin CSS px → the containing block, through the canvas-local mapping. */
function toOverlay(rect: FocusOverlayRect, origin: Point, point: Point): Point {
  const canvas = twinPointToCanvas(rect, origin, point.x, point.y);
  return { x: canvas.x - origin.x, y: canvas.y - origin.y };
}

/** Inspect mode's twin-space outlines placed over the twin as it sits now. */
export function inspectOverlay(
  view: FocusInspectView,
  rect: FocusOverlayRect,
  origin: Point,
): FocusInspectOverlay {
  const shape = (outline: FocusInspectOutline): FocusInspectShape => ({
    key: outline.key,
    points: outline.quad.map((point) => toOverlay(rect, origin, point)),
    componentAccent: outline.componentAccent,
  });
  return {
    hover: view.hover ? shape(view.hover) : null,
    selection: view.selection.map(shape),
    clip: [
      { x: 0, y: 0 },
      { x: rect.width, y: 0 },
      { x: rect.width, y: rect.height },
      { x: 0, y: rect.height },
    ].map((point) => toOverlay(rect, origin, point)),
  };
}

function liveRect(
  doc: WorkspaceDoc,
  ports: CanvasViewStatePorts,
  hasSession: boolean,
  frameId: string,
  device: FocusDeviceId,
  customWidth: number | null,
): { rect: FocusOverlayRect | null; origin: Point } {
  const { originX, originY } = ports.viewportSize.getState();
  const origin = containingOrigin(hasSession, originX, originY);
  const graph = ports.scene.getState().graph;
  const { x, y, scale } = ports.viewport.getState();
  return {
    origin,
    rect: graph
      ? computeRect(
          doc,
          graph,
          frameId,
          device,
          { x, y, scale },
          origin,
          customWidth,
        )
      : null,
  };
}

/**
 * Space held in the editor window, read as the canvas's NavigationHandler
 * reads it: down outside a text field (and not as a Cmd / Ctrl chord), up on
 * release, dropped on blur — which also fires when focus moves into the twin,
 * whose own reports take over from there.
 */
function useHostPanHold(): boolean {
  const [held, setHeld] = useState(false);
  const onKeyDown = useCallback((event: KeyboardEvent) => {
    if (
      isKey(event, 'space') &&
      !event.metaKey &&
      !event.ctrlKey &&
      !isInputOwnedEvent(event)
    )
      setHeld(true);
  }, []);
  const onKeyUp = useCallback((event: KeyboardEvent) => {
    if (isKey(event, 'space')) setHeld(false);
  }, []);
  const onBlur = useCallback(() => setHeld(false), []);
  useWindowEvent('keydown', onKeyDown);
  useWindowEvent('keyup', onKeyUp);
  useWindowEvent('blur', onBlur);
  return held;
}

/**
 * Focus mode's overlay model: where the live twin sits over its frame, the
 * twin's lifetime, and the actions the bar and the dimmed canvas offer. Follows
 * the camera through the viewport subscriptions it already reads — no frame
 * loop while idle.
 */
export function useFocusOverlay(frameId: string): FocusOverlayModel {
  const doc = useWorkspaceDoc();
  const session = useOptionalCanvasSession();
  const hasSession = session !== null;
  const ports = useCanvasPorts();
  const graph = useSceneGraph();
  const pageId = useScenePageId();
  const presence = useWorkspacePresence();
  const { device, customWidth, exit, setDevice, setCustomWidth } =
    useFocusMode();
  const report = useFocusTwinReport();
  const { setSelection } = useSelectionActions();
  // Re-render on the frame's committed and previewed (effective) changes.
  const node = useSceneNode(frameId);
  useEffectiveSceneRevision([frameId], presence, graph);
  const x = useStore(ports.viewport, (state) => state.x);
  const y = useStore(ports.viewport, (state) => state.y);
  const scale = useStore(ports.viewport, (state) => state.scale);
  const originX = useStore(ports.viewportSize, (state) => state.originX);
  const originY = useStore(ports.viewportSize, (state) => state.originY);
  const visible = useStore(ports.viewportSize, (state) =>
    state.visible.width > 0 && state.visible.height > 0 ? state.visible : null,
  );
  const canvasWidth = useStore(ports.viewportSize, (state) => state.width);
  const canvasHeight = useStore(ports.viewportSize, (state) => state.height);
  useFocusKeyboardGuard(true, exit);
  const [inspectView, setInspectView] = useState<FocusInspectView | null>(null);
  const hostPanHold = useHostPanHold();
  const [twinPanHold, setTwinPanHold] = useState(false);

  const origin = containingOrigin(hasSession, originX, originY);
  const rect = graph
    ? computeRect(
        doc,
        graph,
        frameId,
        device,
        { x, y, scale },
        origin,
        customWidth,
      )
    : null;
  const bar = rect
    ? barPlacement(
        rect,
        origin,
        visible ?? { x: 0, y: 0, width: canvasWidth, height: canvasHeight },
      )
    : null;

  const binding = session?.binding;
  const focusMode = session?.focusMode ?? useFocusModeStore;
  const attachTwin = useCallback(
    (element: HTMLIFrameElement | null) => {
      const page = pageId === undefined ? undefined : doc.getPage(pageId);
      if (!element || !page) return undefined;
      const focusOn = (target: string) => {
        setSelection([nodeSceneTarget(target)]);
        zoomToNodes(doc, [target], ports);
      };
      const twin = new FocusTwin({
        doc,
        page,
        frameId,
        device,
        frame: {
          load: (html) => {
            element.srcdoc = html;
          },
          post: (message) => element.contentWindow?.postMessage(message, '*'),
          isSource: (source) =>
            source !== null && source === element.contentWindow,
          subscribeLoad: (listener) => {
            element.addEventListener('load', listener);
            return () => element.removeEventListener('load', listener);
          },
        },
        messages: window,
        viewport: ports.viewport,
        // Reads the live rect, so a pan or zoom between twin events is respected.
        toCanvas: (twinX, twinY) => {
          const live = liveRect(
            doc,
            ports,
            hasSession,
            frameId,
            device,
            focusMode.getState().customWidth,
          );
          return live.rect
            ? twinPointToCanvas(live.rect, live.origin, twinX, twinY)
            : { x: twinX, y: twinY };
        },
        binding,
        onExit: () => focusMode.getState().exit(),
        // The twin is keyed on the frame, so a store change remounts it on the
        // new target; the device carries over (the store keeps it).
        onNavigate: (target) => {
          focusMode.getState().navigate(target);
          focusOn(target);
        },
        onSelect: (target) => setSelection([target]),
        selection: {
          read: () => ports.selection.getState().selection.targets.values(),
          subscribe: (listener) => ports.selection.subscribe(listener),
        },
        onInspect: setInspectView,
        onPanHold: setTwinPanHold,
        onBack: () => {
          const store = focusMode.getState();
          if (store.history.length === 0) return;
          store.back();
          const target = focusMode.getState().frameId;
          if (target !== null) focusOn(target);
        },
      });
      twin.start();
      return () => twin.dispose();
    },
    [
      doc,
      pageId,
      frameId,
      device,
      ports,
      hasSession,
      binding,
      focusMode,
      setSelection,
    ],
  );

  const actions = useMemo<FocusOverlayModel['actions']>(
    () => ({
      exit,
      setDevice,
      setCustomWidth,
      selectNode: (nodeId) => setSelection([nodeSceneTarget(nodeId)]),
      viewport: () => {
        const state = ports.viewport.getState();
        return { x: state.x, y: state.y, scale: state.scale };
      },
      setViewport: (next) => ports.viewport.getState().setViewport(next),
      wheel: (input) => {
        const viewport = ports.viewport.getState();
        const size = ports.viewportSize.getState();
        viewport.setViewport(
          wheelToViewport(
            { x: viewport.x, y: viewport.y, scale: viewport.scale },
            input,
            {
              x: input.clientX - size.originX,
              y: input.clientY - size.originY,
            },
          ),
        );
      },
    }),
    [exit, setDevice, setCustomWidth, setSelection, ports],
  );

  return {
    state: {
      frameId,
      name: node?.name ?? 'Frame',
      rect,
      bar,
      positioning: hasSession ? 'absolute' : 'fixed',
      device,
      customWidth,
      report,
      inspect:
        inspectView && rect ? inspectOverlay(inspectView, rect, origin) : null,
      panHold: hostPanHold || twinPanHold,
    },
    actions,
    meta: {
      twinKey: `${doc.id}|${pageId ?? ''}|${frameId}|${device}`,
      attachTwin,
    },
  };
}
