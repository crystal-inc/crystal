import { createAgentScenePresentation } from './scene-presentation/AgentScenePresentation';
import type { ScenePresentationReader } from './scene-presentation/captureScenePresentation';
import {
  containerLabelAccessoryPlacement,
  type ContainerLabelPresentation,
  type SceneReveal,
} from '@repo/renderer';
import {
  createAgentCanvasMotion,
  AGENT_CANVAS_SCAN_MS,
  type AgentCanvasMotion,
} from './agentCanvasMotion';
import { AGENT_WORK_CELL_DELAYS_MS } from './agentWorkIndicatorTiming';
import { createCacheScope } from '@repo/shared';
import type { ViewportState } from '@repo/engine/geometry';
import type { WorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';
import type {
  AgentCanvasActivityStore,
  CanvasActivity,
  CanvasCommitReceipt,
} from '../application/agentCanvasActivity';
import {
  collapseCanvasQuad,
  interpolateCanvasQuad,
  type CanvasQuad,
} from './agentCanvasGeometry';

export interface AgentCanvasPresentationSource {
  readonly documentVisibility?: 'browser' | 'native-window';
  readonly store: AgentCanvasActivityStore;
  getGeometry(id: string): CanvasQuad | null;
  captureGeometry(): (id: string) => CanvasQuad | null;
  captureChanges?(isGrowing: (id: string) => boolean): ScenePresentationReader;
  getAncestorIds?(id: string): readonly string[];
  setReveals?(reveals: readonly SceneReveal[]): void;
  getRootIds(): readonly string[];
  getFrameLabel?(id: string): ContainerLabelPresentation | null;
  subscribeFrameLabels?(listener: () => void): () => void;
  getFrameIds(ids: readonly string[]): readonly string[];
  getPageId(): string;
  getViewport(): ViewportState;
  subscribeGeometry(listener: () => void): () => void;
  subscribeViewport(listener: () => void): () => void;
  subscribeCanonical(
    listener: (event: WorkspaceCanonicalActivity) => void,
  ): () => void;
}
interface Effect {
  readonly activity: CanvasActivity;
  readonly key: string;
  readonly owner: string;
  readonly id: string;
  readonly group: SVGGElement;
  readonly polygon: SVGPolygonElement;
  readonly clip: SVGPolygonElement;
  readonly motion: AgentCanvasMotion | null;
  readonly operation: CanvasActivity['operation'];
  readonly preview: boolean;
  readonly created: boolean;
  readonly receipt?: CanvasCommitReceipt;
  displayed: CanvasQuad;
  readonly settleDeadline: number;
  from: CanvasQuad;
  to: CanvasQuad;
  start: number;
  duration: number;
  expires: number;
  removed: boolean;
  moving: boolean;
  working: boolean;
}
const SVG = 'http://www.w3.org/2000/svg';
let presentationId = 0;
const keyOf = (r: CanvasCommitReceipt) =>
  `${r.generation}:${r.serverSequence}:${r.stateHash}`;
const points = (q: CanvasQuad) => q.map((p) => `${p.x},${p.y}`).join(' ');
const bounds = (q: CanvasQuad) => ({
  x: Math.min(...q.map((p) => p.x)),
  y: Math.min(...q.map((p) => p.y)),
  width: Math.max(...q.map((p) => p.x)) - Math.min(...q.map((p) => p.x)),
  height: Math.max(...q.map((p) => p.y)) - Math.min(...q.map((p) => p.y)),
});
const same = (a: CanvasQuad, b: CanvasQuad) =>
  a.every((p, i) => p.x === b[i]?.x && p.y === b[i]?.y);

/** Owned DOM chrome shared by WASM and native; never mutates content or selection. */
export function mountAgentCanvasPresentation(
  root: HTMLElement,
  source: AgentCanvasPresentationSource,
): () => void {
  const prefix = `agent-canvas-${++presentationId}`;
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '100%');
  svg.setAttribute('aria-hidden', 'true');
  const defs = document.createElementNS(SVG, 'defs');
  svg.append(defs);
  const world = document.createElementNS(SVG, 'g');
  const frameWork = document.createElementNS(SVG, 'g');
  world.append(frameWork);
  // View-owned DOM records: at most one outline for each active root frame.
  const workingFrames = new Map<string, SVGPolygonElement>();
  svg.append(world);
  root.append(svg);
  const loader = document.createElement('div');
  loader.className = 'agent-canvas-loader';
  loader.dataset.agentLoader = '';
  loader.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 9; i++) {
    const cell = document.createElement('i');
    cell.style.setProperty('--cell-delay', `${AGENT_WORK_CELL_DELAYS_MS[i]}ms`);
    loader.append(cell);
  }
  root.append(loader);
  const media =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
  const effects = new Map<string, Effect>();
  const sceneMotion = createAgentScenePresentation(source);
  // View-only, bounded backlog; retaining a scan never delays its RPC response.
  const pendingEffects = new Map<
    string,
    {
      activity: CanvasActivity;
      id: string;
      from: CanvasQuad;
      to: CanvasQuad;
      removed: boolean;
      created: boolean;
    }
  >();
  const clearSceneMotion = () => sceneMotion.clear();
  const effectReadyAt = sceneMotion.readyAt;
  // Eight exact-row readers retain immutable page node references. Resolve only
  // addressed old boxes; release on matching paint, eviction, or view disposal.
  const cache = createCacheScope();
  const before = cache.boundedMap<string, (id: string) => CanvasQuad | null>(8);
  const runFrames = cache.boundedMap<string, readonly string[]>(128);
  let latestRow: string | null = null;
  let raf: number | null = null;
  let updating = false;
  let disposed = false;
  // Native WebKit can report a hidden document while its window remains visible.
  // Browser tabs retain their visibility lifecycle; native windows use host paint scheduling.
  const documentIsHidden = () =>
    source.documentVisibility !== 'native-window' && document.hidden;
  let hidden = documentIsHidden();
  root.hidden = hidden;
  let effectCounter = 0;
  const reduced = () => media?.matches ?? false;
  const paint = (effect: Effect, quad: CanvasQuad) => {
    const fraction = sceneMotion.fraction(effect.id, performance.now());
    const visible =
      fraction < 1
        ? interpolateCanvasQuad(
            [quad[0], quad[1], quad[1], quad[0]],
            quad,
            fraction,
          )
        : quad;
    effect.displayed = visible;
    const value = points(visible);
    if (effect.polygon.getAttribute('points') === value) return;
    effect.polygon.setAttribute('points', value);
    effect.clip.setAttribute('points', value);
    effect.motion?.paint(visible);
  };
  const remove = (effect: Effect) => {
    effect.motion?.dispose();
    effect.group.remove();
    effect.clip.parentElement?.remove();
    effects.delete(effect.key);
  };
  let workingTop: ({ id: string } & ReturnType<typeof bounds>) | undefined;
  let hasVisibleWork = false;
  let attachedPageId = source.getPageId();
  const rebindPage = () => {
    const pageId = source.getPageId();
    if (pageId === attachedPageId) return false;
    attachedPageId = pageId;
    clearSceneMotion();
    pendingEffects.clear();
    for (const effect of [...effects.values()]) remove(effect);
    before.clear();
    runFrames.clear();
    frameWork.replaceChildren();
    workingFrames.clear();
    workingTop = undefined;
    hasVisibleWork = false;
    if (raf !== null) cancelAnimationFrame(raf);
    raf = null;
    return true;
  };
  // Scene reads belong to activity/layout changes and animation ticks, never pan/zoom.
  const updateWorkingFrames = () => {
    const snapshot = source.store.getSnapshot();
    // A completed short call may still be presenting its first scan. Borrow
    // that exact effect lifetime; never extend the document's actual busy state.
    const settling = [...effects.values()].filter(
      (effect) =>
        effect.operation !== 'read' &&
        effect.expires > performance.now() &&
        !snapshot.interrupted.some((key) => effect.key.startsWith(`${key}:`)),
    );
    const active = snapshot.runs.filter(
      (r) =>
        r.frameWork &&
        (r.frameTargets?.length
          ? r.frameTargets.some(
              (target) => target.pageId === source.getPageId(),
            )
          : r.pageIds.length === 0 || r.pageIds.includes(source.getPageId())),
    );
    if (active.length === 0 && settling.length === 0) {
      runFrames.clear();
      hasVisibleWork = false;
      workingTop = undefined;
      loader.hidden = true;
      frameWork.replaceChildren();
      workingFrames.clear();
      return;
    }
    hasVisibleWork = true;
    const owners = new Set([
      ...active.map((r) => r.key),
      ...settling.map((effect) => effect.owner),
    ]);
    for (const key of runFrames.keys())
      if (!owners.has(key)) runFrames.delete(key);
    const hinted = [
      ...active.flatMap((run) => {
        const frames = source.getFrameIds(
          run.frameTargets
            ? run.frameTargets
                .filter((t) => t.pageId === source.getPageId())
                .map((t) => t.nodeId)
            : run.frameIds,
        );
        if (frames.length) runFrames.set(run.key, frames);
        return frames.length
          ? frames
          : (runFrames.get(run.key) ?? []).filter(
              (id) => source.getGeometry(id) !== null,
            );
      }),
      ...settling.flatMap((effect) => {
        const frames = source.getFrameIds([effect.id]);
        return frames.length ? frames : (runFrames.get(effect.owner) ?? []);
      }),
    ];
    const ids = [...new Set(hinted.length ? hinted : source.getRootIds())];
    const roots = ids
      .flatMap((id) => {
        const q = source.getGeometry(id);
        if (!q) return [];
        const fraction = sceneMotion.fraction(id, performance.now());
        const quad =
          fraction < 1
            ? interpolateCanvasQuad([q[0], q[1], q[1], q[0]], q, fraction)
            : q;
        return [{ id, quad, ...bounds(quad) }];
      })
      .sort((a, b) => a.y - b.y || a.x - b.x);
    const outlined = hinted.length ? roots : roots.slice(0, 1);
    const visibleFrames = new Set(outlined.map((frame) => frame.id));
    for (const [id, outline] of workingFrames) {
      if (!visibleFrames.has(id)) {
        outline.remove();
        workingFrames.delete(id);
      }
    }
    for (const frame of outlined) {
      const quad = frame.quad;
      let outline = workingFrames.get(frame.id);
      if (!outline) {
        outline = document.createElementNS(SVG, 'polygon');
        outline.classList.add('agent-canvas-working-frame');
        outline.dataset.agentWorkingFrame = frame.id;
        outline.setAttribute('vector-effect', 'non-scaling-stroke');
        frameWork.append(outline);
        workingFrames.set(frame.id, outline);
      }
      const value = points(quad);
      if (outline.getAttribute('points') !== value)
        outline.setAttribute('points', value);
      outline.style.visibility =
        sceneMotion.readyAt(frame.id, true, performance.now(), 'edit') >
        performance.now()
          ? 'hidden'
          : 'visible';
    }
    workingTop = roots[0];
  };
  const positionLoader = (x: number, y: number, angleRad = 0) => {
    const transform = `translate3d(${x}px, ${y}px, 0) rotate(${angleRad}rad)`;
    if (loader.style.transform !== transform)
      loader.style.transform = transform;
  };
  const updateViewport = () => {
    if (rebindPage()) updateWorkingFrames();
    const vp = source.getViewport();
    const transform = `translate(${vp.x} ${vp.y}) scale(${vp.scale})`;
    if (world.getAttribute('transform') !== transform)
      world.setAttribute('transform', transform);
    if (!hasVisibleWork) {
      loader.hidden = true;
      return;
    }
    const top = workingTop;
    const label = top && source.getFrameLabel?.(top.id);
    if (source.getFrameLabel) {
      // The renderer owns eligibility, LOD, collision and rotation. No sticky
      // viewport fallback: when the frame name disappears, its accessory does too.
      if (!label) {
        loader.hidden = true;
        return;
      }
      const b = label.bounds.aabb;
      loader.hidden =
        hidden ||
        (root.clientWidth > 0 &&
          (b.x + b.width <= 0 || b.x >= root.clientWidth)) ||
        (root.clientHeight > 0 &&
          (b.y + b.height <= 0 || b.y >= root.clientHeight));
      const { origin, angleRad } = containerLabelAccessoryPlacement(label, 8);
      positionLoader(origin.x, origin.y, angleRad);
      loader.style.opacity = String(label.opacity);
    } else {
      // Standalone adapters without renderer label readback retain their
      // existing geometry fallback. Product canvases always supply the port.
      loader.hidden = hidden;
      if (top) {
        const left = (top.x + top.width) * vp.scale + vp.x - 11;
        const y = top.y * vp.scale + vp.y - 19;
        positionLoader(
          root.clientWidth > 0
            ? Math.max(8, Math.min(left, root.clientWidth - 19))
            : left,
          root.clientHeight > 0
            ? Math.max(8, Math.min(y, root.clientHeight - 19))
            : y,
        );
      } else {
        positionLoader(Math.max(8, root.clientWidth - 19), 8);
      }
    }
  };
  const updateChrome = () => {
    rebindPage();
    updateWorkingFrames();
    updateViewport();
  };
  const tick = (now: number) => {
    raf = null;
    if (disposed || hidden) return;
    const growing = sceneMotion.refresh(now);
    let next = growing;
    for (const [key, pending] of pendingEffects) {
      const readyAt = effectReadyAt(
        pending.id,
        pending.created,
        now,
        pending.activity.operation,
      );
      if (readyAt > now) {
        next = true;
        continue;
      }
      pendingEffects.delete(key);
      const snapshot = source.store.getSnapshot();
      if (snapshot.interrupted.includes(pending.activity.owner)) continue;
      const stillWorking = snapshot.activities.some(
        (activity) =>
          activity.key === pending.activity.key && activity.phase === 'working',
      );
      const activity =
        pending.activity.phase === 'working' && !stillWorking
          ? { ...pending.activity, phase: 'committed' as const }
          : pending.activity;
      const current = source.getGeometry(pending.id);
      if (!current && !pending.removed) continue;
      const effect = create(
        activity,
        pending.id,
        pending.created ? (current ?? pending.from) : pending.from,
        current ?? pending.to,
        pending.removed,
        pending.created,
      );
      if (
        effect &&
        activity.phase === 'committed' &&
        activity.operation !== 'edit'
      )
        effect.expires = now + AGENT_CANVAS_SCAN_MS[activity.operation];
    }
    for (const effect of [...effects.values()]) {
      if (now >= effect.expires) {
        remove(effect);
        continue;
      }
      if (sceneMotion.hasFrame(effect.id)) effect.moving = false;
      if (sceneMotion.hasFrame(effect.id) || (effect.created && !effect.moving))
        paint(effect, effect.to);
      if (effect.moving) {
        const progress = reduced()
          ? 1
          : Math.min(1, (now - effect.start) / effect.duration);
        const ease = 1 - Math.pow(1 - progress, 3);
        paint(effect, interpolateCanvasQuad(effect.from, effect.to, ease));
        if (effect.removed) effect.group.style.opacity = String(1 - ease);
        if (progress === 1) effect.moving = false;
      }
      if (!effect.working && !effect.removed) {
        const remaining = effect.expires - now;
        if (remaining < 150)
          effect.group.style.opacity = String(reduced() ? 1 : remaining / 150);
      }
      next ||= effect.moving || !effect.working;
    }
    updateChrome();
    if (next) raf = requestAnimationFrame(tick);
  };
  const wake = () => {
    if (!disposed && !hidden && raf === null) raf = requestAnimationFrame(tick);
  };
  const create = (
    activity: CanvasActivity,
    id: string,
    from: CanvasQuad,
    to: CanvasQuad,
    removed: boolean,
    created = false,
  ) => {
    const key = `${activity.key}:${id}`;
    const at = effectReadyAt(
      id,
      created,
      performance.now(),
      activity.operation,
    );
    if (!reduced() && at > performance.now()) {
      if (pendingEffects.has(key) || pendingEffects.size < 128) {
        pendingEffects.set(key, { activity, id, from, to, removed, created });
        wake();
      }
      return null;
    }
    const existing =
      effects.get(key) ??
      (activity.phase === 'working'
        ? [...effects.values()].find(
            (e) =>
              e.working && e.id === id && e.operation === activity.operation,
          )
        : undefined);
    if (existing) return existing;
    if (effects.size >= 6) {
      // Newly revealed content takes priority over fading earlier edit feedback.
      const earlier =
        activity.operation === 'edit' && created
          ? [...effects.values()].find(
              (effect) =>
                !effect.working &&
                effect.operation === 'edit' &&
                !effect.created,
            )
          : undefined;
      if (!earlier) return null;
      remove(earlier);
    }
    const group = document.createElementNS(SVG, 'g');
    group.dataset.agentEffect = activity.operation;
    const clipPath = document.createElementNS(SVG, 'clipPath');
    clipPath.id = `${prefix}-${++effectCounter}`;
    const clip = document.createElementNS(SVG, 'polygon');
    clipPath.append(clip);
    defs.append(clipPath);
    const polygon = document.createElementNS(SVG, 'polygon');
    polygon.setAttribute('fill', 'none');
    polygon.setAttribute('stroke', 'currentColor');
    polygon.setAttribute('stroke-width', '1');
    polygon.setAttribute('vector-effect', 'non-scaling-stroke');
    group.append(polygon);
    const motion =
      activity.operation !== 'edit' && activity.animate && !reduced()
        ? createAgentCanvasMotion(defs, clipPath.id, activity.operation)
        : null;
    if (motion) group.append(motion.element);
    polygon.setAttribute(
      'opacity',
      activity.operation === 'edit'
        ? '1'
        : activity.operation === 'read'
          ? '.27'
          : activity.operation === 'look'
            ? '0'
            : '.32',
    );
    const now = performance.now();
    const changed = !same(from, to);
    const duration =
      reduced() || sceneMotion.hasFrame(id)
        ? 0
        : removed
          ? 320
          : changed
            ? 600
            : 0;
    const working = activity.phase === 'working';
    const effect: Effect = {
      activity,
      key,
      owner: activity.owner,
      id,
      group,
      polygon,
      clip,
      motion,
      operation: activity.operation,
      preview: activity.previewGeometry !== undefined,
      created,
      receipt: activity.receipt,
      displayed: from,
      settleDeadline: now + 1500,
      from,
      to,
      start: now,
      duration,
      expires: working ? Infinity : now + duration + 550,
      removed,
      moving: duration > 0,
      working,
    };
    if (removed) effect.expires = now + (duration || 1);
    effects.set(key, effect);
    world.append(group);
    paint(effect, duration ? from : to);
    wake();
    return effect;
  };
  const update = () => {
    if (disposed || updating) return;
    updating = true;
    rebindPage();
    try {
      const snapshot = source.store.getSnapshot();
      const active = new Set<string>();
      for (const activity of snapshot.activities) {
        if (activity.phase === 'committed') {
          if (
            latestRow !== null &&
            activity.receipt &&
            latestRow !== keyOf(activity.receipt)
          ) {
            source.store.consume(activity.key);
            continue;
          }
          const previous = activity.receipt
            ? before.get(keyOf(activity.receipt))
            : undefined;
          const removedIds = new Set(activity.removedIds ?? []);
          const createdIds = new Set(activity.createdIds ?? []);
          const ids = activity.targets
            ? activity.targets
                .filter((t) => t.pageId === source.getPageId())
                .map((t) => t.nodeId)
            : activity.pageId === null || activity.pageId === source.getPageId()
              ? activity.nodeIds
              : [];
          for (const id of ids) {
            // Visible chrome is capped in create(), but hidden reveal blocks
            // still need to enqueue their outline for their own presentation time.
            for (const effect of [...effects.values()])
              if (
                !effect.receipt &&
                effect.id === id &&
                effect.operation === 'edit'
              )
                remove(effect);
            const old = activity.previewGeometry
              ? activity.previewGeometry.before
              : previous?.(id);
            const current = activity.previewGeometry
              ? activity.previewGeometry.after
              : source.getGeometry(id);
            const removed = removedIds.has(id) && !current;
            if (removed && old)
              create(activity, id, old, collapseCanvasQuad(old), true);
            else if (current) {
              // New nodes (including newly resolved instance targets) have no old pose.
              // Follow layout immediately; only existing elements interpolate a resize.
              const created = createdIds.has(id) || old === null;
              create(
                activity,
                id,
                created ? current : (old ?? current),
                current,
                false,
                created,
              );
            }
          }
          if (activity.receipt) before.delete(keyOf(activity.receipt));
          source.store.consume(activity.key);
        } else {
          for (const id of activity.pageId === null ||
          activity.pageId === source.getPageId()
            ? activity.nodeIds
            : []) {
            const current = source.getGeometry(id);
            if (!current) continue;
            const effect = create(activity, id, current, current, false);
            if (effect) {
              active.add(effect.key);
              effect.to = current;
              if (!effect.moving) paint(effect, current);
            }
          }
        }
      }
      for (const effect of effects.values())
        if (effect.working && !active.has(effect.key)) {
          effect.working = false;
          effect.expires = Math.max(
            effect.start +
              (effect.operation === 'edit'
                ? 150
                : AGENT_CANVAS_SCAN_MS[effect.operation]),
            performance.now() + 150,
          );
          wake();
        }
      for (const effect of effects.values()) {
        if (
          !effect.working &&
          effect.operation !== 'edit' &&
          snapshot.interrupted.some((key) => effect.key.startsWith(`${key}:`))
        ) {
          effect.expires = Math.min(effect.expires, performance.now() + 150);
          wake();
        }
      }
      updateChrome();
    } finally {
      updating = false;
    }
  };
  const updateGeometry = () => {
    rebindPage();
    if (!reduced() && !hidden && sceneMotion.refresh(performance.now())) wake();
    for (const effect of effects.values()) {
      if (
        effect.preview ||
        effect.removed ||
        (effect.receipt &&
          latestRow !== null &&
          keyOf(effect.receipt) !== latestRow &&
          !sceneMotion.hasFrame(effect.id))
      )
        continue;
      const q = source.getGeometry(effect.id);
      if (!q) continue;
      if (
        !same(effect.to, q) &&
        !effect.working &&
        effect.operation === 'edit' &&
        !effect.created &&
        performance.now() < effect.settleDeadline
      ) {
        effect.from = effect.displayed;
        effect.start = performance.now();
        effect.duration = reduced() ? 0 : 600;
        effect.expires = Math.min(
          effect.settleDeadline,
          effect.start + effect.duration + 550,
        );
        effect.moving = effect.duration > 0;
        wake();
      }
      effect.to = q;
      if (!effect.moving) paint(effect, q);
    }
    update();
  };
  const offCanonical = source.subscribeCanonical((event) => {
    rebindPage();
    latestRow = keyOf(event);
    for (const effect of [...effects.values()])
      if (
        effect.receipt &&
        keyOf(effect.receipt) !== latestRow &&
        !sceneMotion.hasFrame(effect.id)
      )
        remove(effect);
    if (!reduced() && !hidden) {
      sceneMotion.canonical(event, performance.now());
      if (sceneMotion.refresh(performance.now())) wake();
    }
    if (
      event.phase === 'before' &&
      event.delivery !== 'backfill' &&
      event.author?.kind === 'agent'
    )
      before.set(keyOf(event), source.captureGeometry());
    if (event.phase === 'applied') {
      for (const effect of [...effects.values()]) {
        if (
          effectReadyAt(
            effect.id,
            effect.created,
            performance.now(),
            effect.operation,
          ) > performance.now()
        ) {
          remove(effect);
          create(
            effect.activity,
            effect.id,
            effect.from,
            effect.to,
            effect.removed,
            effect.created,
          );
        } else {
          if (sceneMotion.hasFrame(effect.id)) effect.moving = false;
          effect.to = source.getGeometry(effect.id) ?? effect.to;
          paint(effect, effect.to);
        }
      }
      if (sceneMotion.frameIds().length) wake();
      updateChrome();
    }
  });
  const offStore = source.store.subscribe(update);
  const offGeometry = source.subscribeGeometry(updateGeometry);
  const offViewport = source.subscribeViewport(updateViewport);
  const offFrameLabels = source.subscribeFrameLabels?.(updateViewport);
  const onVisibility = () => {
    hidden = documentIsHidden();
    root.hidden = hidden;
    if (hidden) {
      clearSceneMotion();
      pendingEffects.clear();
      if (raf !== null) cancelAnimationFrame(raf);
      raf = null;
      for (const effect of [...effects.values()])
        if (!effect.working) remove(effect);
    } else {
      update();
      wake();
    }
  };
  const onMotion = () => {
    root.classList.toggle('agent-canvas-reduced', reduced());
    if (reduced()) clearSceneMotion();
    for (const effect of effects.values()) {
      effect.moving = false;
      paint(effect, effect.to);
    }
    wake();
  };
  const onInteract = () => {
    clearSceneMotion();
    // Release queued visual effects immediately along with the content.
    wake();
  };
  document.addEventListener('pointerdown', onInteract, true);
  document.addEventListener('keydown', onInteract, true);
  document.addEventListener('visibilitychange', onVisibility);
  media?.addEventListener('change', onMotion);
  onMotion();
  update();
  return () => {
    if (disposed) return;
    disposed = true;
    if (raf !== null) cancelAnimationFrame(raf);
    offStore();
    offGeometry();
    offViewport();
    offFrameLabels?.();
    offCanonical();
    clearSceneMotion();
    pendingEffects.clear();
    document.removeEventListener('pointerdown', onInteract, true);
    document.removeEventListener('keydown', onInteract, true);
    document.removeEventListener('visibilitychange', onVisibility);
    media?.removeEventListener('change', onMotion);
    cache.dispose();
    effects.clear();
    workingFrames.clear();
    root.replaceChildren();
  };
}
