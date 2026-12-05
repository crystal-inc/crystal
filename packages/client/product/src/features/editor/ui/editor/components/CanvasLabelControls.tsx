import {
  createContext,
  use,
  useCallback,
  useState,
  type ReactNode,
} from 'react';
import type { Point } from '@repo/engine/geometry';
import type { CanvasAnimationInstance } from '@repo/renderer';
import { useCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createCanvasAnimationPresentation } from '@/features/editor/core/engine/createCanvasAnimationPresentation';
import { useAppThemeStore } from '@/shared/stores/theme';
import {
  canvasLabelGlyphCatalog,
  CANVAS_LABEL_CONTROL_SIZE,
  readCanvasLabelPalette,
} from './canvasLabelGlyphs';
import {
  canvasLabelPaint,
  canvasLabelStatusOffset,
  type CanvasLabelVisual,
} from './canvasLabelVisual';
import './CanvasLabelControls.css';

const noLabels: readonly string[] = [];
const STATUS_PROXIMITY_PX = 18;
const LABEL_DRAW_BUDGET = 1024;

function createControlRegistry() {
  const controls = new Map<
    HTMLElement,
    { nodeId: string; visual: CanvasLabelVisual }
  >();
  let invalidate: (() => void) | undefined;
  return {
    controls,
    register(element: HTMLElement, nodeId: string, visual: CanvasLabelVisual) {
      controls.set(element, { nodeId, visual });
      invalidate?.();
      return () => {
        controls.delete(element);
        invalidate?.();
      };
    },
    subscribe(listener: () => void) {
      invalidate = listener;
      return () => {
        if (invalidate === listener) invalidate = undefined;
      };
    },
  };
}

const ControlRegistryContext = createContext<ReturnType<
  typeof createControlRegistry
> | null>(null);

export function CanvasLabelControls({
  statusIds,
  persistentStatusIds = noLabels,
  workingStatusIds = noLabels,
  idleProximity,
  className,
  children,
}: {
  statusIds: readonly string[];
  persistentStatusIds?: readonly string[];
  workingStatusIds?: readonly string[];
  idleProximity?: { horizontal: number; above: number; below: number };
  className: string;
  children: ReactNode;
}) {
  const [registry] = useState(createControlRegistry);
  const session = useCanvasSession();
  const attach = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return;
      let current: NonNullable<
        ReturnType<typeof session.getEngine>
      >['containerLabels'];
      let offLayout: (() => void) | undefined;
      const viewport = session.binding.state.viewport;
      const surface =
        element.closest('[data-canvas-view]') ?? element.parentElement;
      let pointer: Point | null = null;
      let near: HTMLElement | null = null;
      let exactStatus = false;
      let disposed = false;
      let paintQueued = false;
      let palette = readCanvasLabelPalette(element);
      const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
      const animations = createCanvasAnimationPresentation(
        () => session.getEngine()?.canvasAnimations,
        canvasLabelGlyphCatalog,
        () => performance.now(),
        () => paint(),
      );
      const paint = () => {
        if (disposed) return;
        const values: CanvasAnimationInstance[] = [];
        const active = element.ownerDocument.activeElement;
        if (current && surface) {
          const camera = viewport.getState();
          const size = {
            width: surface.clientWidth,
            height: surface.clientHeight,
          };
          for (const [control, { nodeId, visual }] of registry.controls) {
            const focused =
              control.contains(active) && !!active?.matches(':focus-visible');
            const group = canvasLabelPaint({
              id: nodeId,
              visual,
              labels: current,
              palette,
              nearby: control === near,
              hovered: control === near && exactStatus,
              focused,
              statusFocused:
                focused && !!active?.closest('.canvas-label-status-idle'),
              menuOpen: !!control.querySelector('[aria-expanded="true"]'),
              reducedMotion: motion?.matches ?? false,
              viewport: camera,
              surface: size,
            });
            if (values.length + group.length > LABEL_DRAW_BUDGET) break;
            values.push(...group);
          }
        }
        animations.set(values);
      };
      const queuePaint = () => {
        if (disposed || paintQueued) return;
        paintQueued = true;
        queueMicrotask(() => {
          paintQueued = false;
          paint();
        });
      };
      const onPalette = () => {
        palette = readCanvasLabelPalette(element);
        paint();
      };
      const onFocus = () => queuePaint();
      const onStatusMenu = new MutationObserver(queuePaint);
      onStatusMenu.observe(element, {
        subtree: true,
        attributes: true,
        attributeFilter: ['aria-expanded'],
      });
      const sizeObserver =
        typeof ResizeObserver === 'function'
          ? new ResizeObserver(queuePaint)
          : undefined;
      if (surface) sizeObserver?.observe(surface);
      const offControls = registry.subscribe(queuePaint);
      const offPalette = useAppThemeStore.subscribe(onPalette);
      motion?.addEventListener('change', paint);
      element.addEventListener('focusin', onFocus);
      element.addEventListener('focusout', onFocus);
      const setNear = (next: HTMLElement | null, overControl = false) => {
        if (near === next && exactStatus === overControl) return false;
        if (near !== next) {
          near?.removeAttribute('data-over-status');
          near = next;
        }
        near?.toggleAttribute('data-over-status', overControl);
        exactStatus = overControl;
        return true;
      };
      const refreshProximity = () => {
        if (!pointer || !current || !surface) {
          return setNear(null);
        }
        const rect = surface.getBoundingClientRect();
        const { x, y, scale } = viewport.getState();
        let nearestId: string | undefined;
        let overControl = false;
        let minDistance = Infinity;
        for (const id of statusIds) {
          const status = current.readStatus?.(id);
          if (!status) continue;
          const offset = canvasLabelStatusOffset(status);
          const dx =
            status.worldAnchor.x * scale + x + offset.x + rect.left - pointer.x;
          const dy =
            status.worldAnchor.y * scale + y + offset.y + rect.top - pointer.y;
          const distance = dx * dx + dy * dy;
          const proximity = status.working ? undefined : idleProximity;
          const horizontal = proximity?.horizontal ?? STATUS_PROXIMITY_PX;
          const vertical =
            (dy > 0 ? proximity?.above : proximity?.below) ??
            STATUS_PROXIMITY_PX;
          if (
            distance >= minDistance ||
            (dx / horizontal) ** 2 + (dy / vertical) ** 2 >= 1
          )
            continue;
          minDistance = distance;
          nearestId = id;
          const halfControl = CANVAS_LABEL_CONTROL_SIZE / 2;
          overControl =
            Math.abs(dx) <= halfControl && Math.abs(dy) <= halfControl;
        }
        return setNear(
          nearestId
            ? element.querySelector<HTMLElement>(
                `[data-status-node-id="${CSS.escape(nearestId)}"]`,
              )
            : null,
          overControl,
        );
      };
      const project = () => {
        refreshProximity();
        paint();
      };
      const onMove = (event: Event) => {
        if (!(event instanceof PointerEvent) || event.pointerType === 'touch')
          return;
        pointer = { x: event.clientX, y: event.clientY };
        const exact =
          event.target instanceof Element
            ? event.target
                .closest('.canvas-label-status-target')
                ?.closest<HTMLElement>('[data-status-node-id]')
            : null;
        const changed =
          exact && element.contains(exact)
            ? setNear(exact, true)
            : refreshProximity();
        if (changed) paint();
      };
      const onLeave = () => {
        pointer = null;
        if (setNear(null)) paint();
      };
      const bind = () => {
        const next = session.getEngine()?.containerLabels;
        if (next === current) return;
        offLayout?.();
        current?.setLabelControls?.([], []);
        current = next;
        current?.setLabelControls?.(
          persistentStatusIds,
          statusIds,
          workingStatusIds,
        );
        offLayout =
          current?.subscribeLayout?.(project) ?? current?.subscribe(project);
        project();
      };
      const applyCamera = ({
        x,
        y,
        scale,
      }: ReturnType<typeof viewport.getState>) => {
        element.style.setProperty('--label-camera-x', `${x}px`);
        element.style.setProperty('--label-camera-y', `${y}px`);
        element.style.setProperty('--label-camera-scale', String(scale));
        project();
      };
      applyCamera(viewport.getState());
      const offCamera = viewport.subscribe((next, prev) => {
        if (next.x !== prev.x || next.y !== prev.y || next.scale !== prev.scale)
          applyCamera(next);
      });
      surface?.addEventListener('pointermove', onMove, {
        passive: true,
        capture: true,
      });
      surface?.addEventListener('pointerleave', onLeave);
      const unsubscribe = session.subscribeRenderer(bind);
      bind();
      return () => {
        disposed = true;
        unsubscribe();
        offCamera();
        offLayout?.();
        offPalette();
        offControls();
        onStatusMenu.disconnect();
        sizeObserver?.disconnect();
        motion?.removeEventListener('change', paint);
        element.removeEventListener('focusin', onFocus);
        element.removeEventListener('focusout', onFocus);
        animations.dispose();
        surface?.removeEventListener('pointermove', onMove, true);
        surface?.removeEventListener('pointerleave', onLeave);
        setNear(null);
        current?.setLabelControls?.([], []);
      };
    },
    [
      session,
      persistentStatusIds,
      statusIds,
      workingStatusIds,
      idleProximity,
      registry,
    ],
  );
  return (
    <ControlRegistryContext value={registry}>
      <div ref={attach} className={className}>
        {children}
      </div>
    </ControlRegistryContext>
  );
}

/** Invisible focus and pointer targets follow the renderer's section geometry, including rotated labels. */
export function CanvasLabelControl({
  nodeId,
  visual,
  children,
  fallback,
}: {
  nodeId: string;
  visual: CanvasLabelVisual;
  children: ReactNode;
  fallback?: { anchor: Point; offsetY?: number };
}) {
  const session = useCanvasSession();
  const registry = use(ControlRegistryContext);
  const placement = visual.kind;
  const attach = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return;
      const unregister = registry?.register(element, nodeId, visual);
      let offLabels: (() => void) | undefined;
      let previousTransform = '';
      const update = () => {
        const labels = session.getEngine()?.containerLabels;
        let anchor: Point | undefined;
        let offsetX = 0;
        let offsetY = 0;
        let working = false;
        if (labels) {
          const status = labels.readStatus?.(nodeId);
          if (status) {
            anchor = status.worldAnchor;
            ({ x: offsetX, y: offsetY } = canvasLabelStatusOffset(status));
            working = status.working;
          }
        } else if (fallback) {
          anchor = fallback.anchor;
          offsetY = fallback.offsetY ?? 0;
        }
        const transform = !anchor
          ? ''
          : `translate(
          calc(var(--label-camera-x) + ${anchor.x}px * var(--label-camera-scale) + ${offsetX}px),
          calc(var(--label-camera-y) + ${anchor.y}px * var(--label-camera-scale) + ${offsetY}px)
        )`;
        if (previousTransform !== transform) {
          previousTransform = transform;
          element.style.transform = transform;
        }
        element.toggleAttribute('data-positioned', !!anchor);
        element.toggleAttribute(
          'data-agent-working',
          working || (visual.kind === 'status' && !!visual.forceWorking),
        );
      };
      const bind = () => {
        offLabels?.();
        const labels = session.getEngine()?.containerLabels;
        offLabels =
          labels?.subscribeLayout?.(update) ?? labels?.subscribe(update);
        update();
      };
      const offEngine = session.subscribeRenderer(bind);
      bind();
      return () => {
        offEngine();
        offLabels?.();
        unregister?.();
      };
    },
    [session, nodeId, fallback, visual, registry],
  );
  return (
    <div
      ref={attach}
      className='canvas-label-control'
      data-placement={placement}
      data-status-node-id={nodeId}
    >
      {children}
    </div>
  );
}

/** The native loader position is shared by activity and the idle action. */
export function CanvasLabelStatusSlot({
  status,
  working,
  forceWorking,
}: {
  status?: ReactNode;
  working: ReactNode;
  forceWorking?: boolean;
}) {
  return (
    <div
      className='canvas-label-status'
      data-has-status={status ? '' : undefined}
      data-working={forceWorking ? '' : undefined}
    >
      <div className='canvas-label-status-target'>
        {status ? (
          <div className='canvas-label-status-idle'>{status}</div>
        ) : null}
        <div className='canvas-label-status-working'>{working}</div>
      </div>
    </div>
  );
}
