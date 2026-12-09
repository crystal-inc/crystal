import { boundsFromPoints } from '@repo/engine/geometry';
import {
  canvasReceiptKey,
  type AgentCanvasActivityStore,
  type CanvasActivity,
  type CanvasCommitReceipt,
} from '../application/agentCanvasActivity';
import {
  createAgentScenePresentation,
  type AgentScenePresentationSource,
} from './scene-presentation/AgentScenePresentation';
import {
  CONTAINER_WORKING_INDICATOR_SIZE_PX,
  type ContainerWorkingIndicator,
  type CanvasAnimationPort,
  type CanvasAnimationInstance,
} from '@repo/renderer';
import { AGENT_CANVAS_SCAN_MS } from './agentCanvasMotion';
import {
  createAgentCanvasAnimations,
  agentCanvasWorldPlacement,
  agentCanvasTintAlpha,
} from './agentCanvasAnimations';
import {
  createCacheScope,
  devTrace,
  getDevTraceStore,
  measureDevWork,
} from '@repo/shared';
import { nextTopmostChangeAt } from './frame-growth/nextTopmostChangeAt';
import {
  createAgentImageReveal,
  type AgentImageRevealSource,
} from './image-reveal/agentImageReveal';
import type { WorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';
import {
  collapseCanvasQuad,
  interpolateCanvasQuad,
  type AgentCanvasGeometryListener,
  type CanvasQuad,
  type ReadAgentCanvasGeometry,
} from './agentCanvasGeometry';

export interface AgentCanvasPresentationSource
  extends AgentImageRevealSource, AgentScenePresentationSource {
  readonly documentVisibility?: 'browser' | 'native-window';
  readonly store: AgentCanvasActivityStore;
  getAnimationPort(): CanvasAnimationPort | undefined;
  subscribeRenderer?(listener: () => void): () => void;
  getTints(): readonly number[];
  subscribeTints?(listener: () => void): () => void;
  captureGeometry(): ReadAgentCanvasGeometry;
  getRootIds(): readonly string[];
  getWorkingIndicator(id: string): ContainerWorkingIndicator | null;
  setWorkingFrames(ids: readonly string[]): void;
  subscribeFrameLabels?(listener: () => void): () => void;
  getFrameIds(ids: readonly string[]): readonly string[];
  subscribeGeometry(listener: AgentCanvasGeometryListener): () => void;
  subscribeCanonical(
    listener: (event: WorkspaceCanonicalActivity) => void,
  ): () => void;
}
interface Effect {
  readonly activity: CanvasActivity;
  readonly key: string;
  readonly owner: string;
  readonly id: string;
  readonly animationId: string;
  readonly animationStart: number;
  opacity: number;
  readonly operation: CanvasActivity['operation'];
  readonly preview: boolean;
  readonly created: boolean;
  readonly receipt?: CanvasCommitReceipt;
  displayed: CanvasQuad;
  growing: boolean;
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
const same = (a: CanvasQuad, b: CanvasQuad) =>
  a.every((p, i) => p.x === b[i]?.x && p.y === b[i]?.y);
const clipQuadHeight = (quad: CanvasQuad, fraction: number) =>
  fraction < 1
    ? interpolateCanvasQuad(
        [quad[0], quad[1], quad[1], quad[0]],
        quad,
        fraction,
      )
    : quad;

/** View-owned activity and geometry; playback belongs to the shared renderer. */
export function mountAgentCanvasPresentation(
  root: HTMLElement,
  source: AgentCanvasPresentationSource,
): () => void {
  const animations = createAgentCanvasAnimations(
    source.getAnimationPort,
    () => performance.now(),
    () => refreshRenderer(),
  );
  let loaderGeneration = 0;
  // When unhinted work must next move to another board as boards grow.
  let rankingChangeAt = Infinity;
  const workingFrames = new Map<
    string,
    {
      quad: CanvasQuad;
      start: number;
      visible: boolean;
      loader?: {
        start: number;
        generation: number;
        placement:
          | Extract<CanvasAnimationInstance['placement'], { kind: 'screen' }>
          | undefined;
        opacity: number;
      };
    }
  >();
  const media =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
  const effects = new Map<string, Effect>();
  const sceneMotion = createAgentScenePresentation(source);
  const imageReveal = createAgentImageReveal(source, () => publish());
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
  // Eight exact-row readers retain immutable page node references. Resolve only
  // addressed old boxes; release on matching paint, eviction, or view disposal.
  const cache = createCacheScope();
  const before = cache.boundedMap<string, (id: string) => CanvasQuad | null>(8);
  const runFrames = cache.boundedMap<string, readonly string[]>(128);
  let latestRow: string | null = null;
  let raf: number | null = null;
  let previousTickAt: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let scheduledAt = Infinity;
  const cancelTimer = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    scheduledAt = Infinity;
  };
  const cancelWake = () => {
    cancelTimer();
    if (raf !== null) cancelAnimationFrame(raf);
    raf = null;
    previousTickAt = null;
  };
  let updating = false;
  let disposed = false;
  let appliedActivityRefreshPending = false;
  let pendingGeometryRead: (() => void) | null = null;
  const beginGeometryRead = () => {
    const begin = pendingGeometryRead;
    pendingGeometryRead = null;
    begin?.();
  };
  // Native WebKit can report a hidden document while its window remains visible.
  // Browser tabs retain their visibility lifecycle; native windows use host paint scheduling.
  const documentIsHidden = () =>
    source.documentVisibility !== 'native-window' && document.hidden;
  let hidden = documentIsHidden();
  root.hidden = hidden;
  let effectCounter = 0;
  const reduced = () => media?.matches ?? false;
  const paint = (effect: Effect, quad: CanvasQuad) => {
    effect.growing = sceneMotion.hasFrame(effect.id);
    effect.displayed = sceneMotion.rendererGrows(effect.id)
      ? quad
      : clipQuadHeight(
          quad,
          sceneMotion.fraction(effect.id, performance.now()),
        );
  };
  // Frame reveals, previews, removals and reduced motion retain their presentation paths.
  const canTimeEffect = (effect: Effect) =>
    !effect.working &&
    !effect.removed &&
    !effect.preview &&
    !reduced() &&
    !sceneMotion.hasFrame(effect.id) &&
    source.getAnimationPort()?.supportsInstanceTransitions === true;
  const sampleMovement = (effect: Effect, now: number) => {
    const progress = reduced()
      ? 1
      : Math.max(0, Math.min(1, (now - effect.start) / effect.duration));
    const ease = 1 - (1 - progress) ** 3;
    paint(effect, interpolateCanvasQuad(effect.from, effect.to, ease));
    if (effect.removed) effect.opacity = 1 - ease;
    if (progress === 1) effect.moving = false;
  };
  const remove = (effect: Effect) => {
    effects.delete(effect.key);
  };
  let attachedPageId = source.getPageId();
  const rebindPage = () => {
    const pageId = source.getPageId();
    if (pageId === attachedPageId) return false;
    attachedPageId = pageId;
    beginGeometryRead();
    appliedActivityRefreshPending = false;
    animations.clearPage();
    imageReveal.clear();
    sceneMotion.clear();
    pendingEffects.clear();
    for (const effect of [...effects.values()]) remove(effect);
    before.clear();
    runFrames.clear();
    workingFrames.clear();
    cancelWake();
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
        (r.assignedFrameIds?.length
          ? source.getFrameIds(r.assignedFrameIds).length > 0
          : r.frameTargets?.length
            ? r.frameTargets.some(
                (target) => target.pageId === source.getPageId(),
              )
            : r.pageIds.length === 0 || r.pageIds.includes(source.getPageId())),
    );
    rankingChangeAt = Infinity;
    if (active.length === 0 && settling.length === 0) {
      runFrames.clear();
      workingFrames.clear();
      return;
    }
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
    // Unhinted work goes to the topmost board, which a growing board can overtake.
    const rankByBounds = !hinted.length && ids.length > 1;
    const now = performance.now();
    const placed = ids.flatMap((id) => {
      const q = source.getGeometry(id);
      if (!q) return [];
      const grown = clipQuadHeight(q, sceneMotion.fraction(id, now));
      // A renderer-grown board is drawn at its settled shape; the renderer clips it.
      const quad = sceneMotion.rendererGrows(id) ? q : grown;
      const rank = rankByBounds ? grown : quad;
      return [{ id, quad, settled: q, ...boundsFromPoints(rank) }];
    });
    const roots = [...placed].sort((a, b) => a.y - b.y || a.x - b.x);
    if (
      rankByBounds &&
      roots[0] &&
      ids.some((id) => sceneMotion.hasFrame(id))
    ) {
      const boards = placed.map(({ id, settled }) => ({ id, quad: settled }));
      const at = nextTopmostChangeAt(
        boards,
        roots[0].id,
        sceneMotion.fractionCurve,
        now,
      );
      // One wake at the crossing; the millisecond absorbs the solver's rounding.
      rankingChangeAt = Math.max(now, at) + 1;
    }
    const outlined = hinted.length ? roots : roots.slice(0, 1);
    const visibleFrames = new Set(outlined.map((frame) => frame.id));
    for (const id of workingFrames.keys()) {
      if (!visibleFrames.has(id)) {
        workingFrames.delete(id);
      }
    }
    for (const frame of outlined) {
      const quad = frame.quad;
      const previous = workingFrames.get(frame.id);
      workingFrames.set(frame.id, {
        ...previous,
        quad,
        start: previous?.start ?? performance.now(),
        visible:
          sceneMotion.readyAt(frame.id, true, performance.now(), 'edit') <=
          performance.now(),
      });
    }
  };
  const publish = () => {
    const now = performance.now();
    const tints = source.getTints();
    const values: CanvasAnimationInstance[] = [];
    if (!hidden) {
      values.push(
        ...imageReveal.instances(
          reduced(),
          (id) => sceneMotion.readyAt(id, true, now, 'edit') <= now,
        ),
      );
      for (const [id, frame] of workingFrames)
        if (frame.visible)
          values.push({
            id: `working:${id}`,
            generation: 1,
            clipId: 'breathe',
            elapsedMs: now - frame.start,
            placement: agentCanvasWorldPlacement(frame.quad),
            followNodeId: id,
            ...(sceneMotion.rendererGrows(id) && { growthNodeId: id }),
            tints,
            reducedMotion: reduced(),
          });
      for (const effect of effects.values()) {
        const delegated = canTimeEffect(effect);
        const hasMotion =
          delegated && effect.operation === 'edit' && effect.moving;
        const fadeStart = effect.expires - 150;
        const hasFade = delegated && now >= fadeStart;
        const value = {
          generation: 1,
          elapsedMs: now - effect.animationStart,
          placement: agentCanvasWorldPlacement(
            hasMotion ? effect.to : effect.displayed,
          ),
          // Measured against this node's box: a drag of it carries the effect.
          followNodeId: effect.id,
          ...(sceneMotion.rendererGrows(effect.id) && {
            growthNodeId: effect.id,
          }),
          ...(hasMotion && {
            placementTransition: {
              from: agentCanvasWorldPlacement(effect.from).quad,
              startMs: effect.start - effect.animationStart,
              durationMs: effect.duration,
            },
          }),
          reducedMotion: reduced(),
        };
        const tintAtOpacity = (opacity: number) =>
          hasFade && opacity > 0
            ? {
                tints,
                tintFade: {
                  startMs: fadeStart - effect.animationStart,
                  durationMs: 150,
                  opacity,
                  easing: 'linear' as const,
                },
              }
            : {
                tints: tints.map((tint) =>
                  agentCanvasTintAlpha(tint, effect.opacity * opacity),
                ),
              };
        const alpha =
          effect.operation === 'edit'
            ? 1
            : effect.operation === 'read'
              ? 0.27
              : effect.operation === 'look'
                ? 0
                : 0.32;
        values.push({
          ...value,
          id: `${effect.animationId}:outline`,
          clipId: 'outline',
          ...tintAtOpacity(alpha),
        });
        if (
          effect.operation !== 'edit' &&
          effect.activity.animate &&
          !reduced()
        )
          values.push({
            ...value,
            id: `${effect.animationId}:motion`,
            clipId: effect.operation,
            ...tintAtOpacity(1),
          });
      }
      for (const [id, frame] of workingFrames) {
        const loader = frame.loader;
        if (loader?.placement)
          values.push({
            id: `loader:${id}`,
            generation: loader.generation,
            clipId: 'loader',
            elapsedMs: now - loader.start,
            placement: loader.placement,
            tints: tints.map((tint) =>
              agentCanvasTintAlpha(tint, loader.opacity),
            ),
            reducedMotion: reduced(),
          });
      }
    }
    measureDevWork(
      'agent.animation.set',
      () => animations.set(values),
      () => ({
        instances: values.length,
        effects: effects.size,
        workingFrames: workingFrames.size,
        look: values.some((item) => item.clipId === 'look'),
      }),
    );
  };
  const updateLoaders = (): boolean => {
    if (hidden) return false;
    let changed = false;
    // Use the same resolved indicator that the renderer uses for hover.
    for (const [id, frame] of workingFrames) {
      const indicator = source.getWorkingIndicator(id);
      if (!indicator) {
        if (frame.loader?.placement) {
          frame.loader.placement = undefined;
          changed = true;
        }
        continue;
      }
      const loader = (frame.loader ??= {
        start: performance.now(),
        generation: ++loaderGeneration,
        placement: undefined,
        opacity: indicator.opacity,
      });
      const { worldAnchor, offsetCssPx, angleRad } = indicator;
      const previous = loader.placement;
      if (
        previous &&
        previous.worldAnchor[0] === worldAnchor.x &&
        previous.worldAnchor[1] === worldAnchor.y &&
        previous.offsetCssPx[0] === offsetCssPx.x &&
        previous.offsetCssPx[1] === offsetCssPx.y &&
        previous.rotation === angleRad &&
        loader.opacity === indicator.opacity
      )
        continue;
      changed = true;
      loader.placement = {
        kind: 'screen',
        worldAnchor: [worldAnchor.x, worldAnchor.y],
        offsetCssPx: [offsetCssPx.x, offsetCssPx.y],
        sizeCssPx: [
          CONTAINER_WORKING_INDICATOR_SIZE_PX,
          CONTAINER_WORKING_INDICATOR_SIZE_PX,
        ],
        rotation: angleRad,
      };
      loader.opacity = indicator.opacity;
    }
    return changed;
  };
  const updateChrome = () => {
    rebindPage();
    measureDevWork('agent.animation.working-frames', updateWorkingFrames);
    wake(rankingChangeAt);
    source.setWorkingFrames(hidden ? [] : [...workingFrames.keys()]);
    measureDevWork('agent.animation.loader-and-publish', () => {
      updateLoaders();
      publish();
    });
  };
  const tick = (now: number) => {
    raf = null;
    if (disposed || hidden) return;
    const started = getDevTraceStore() ? performance.now() : undefined;
    const intervalMs = previousTickAt === null ? null : now - previousTickAt;
    if (pendingGeometryRead) {
      measureDevWork('agent.animation.geometry-update', () =>
        updateGeometry(false),
      );
    }
    const nextSceneSample = sceneMotion.paint(now);
    let next = nextSceneSample;
    for (const [key, pending] of pendingEffects) {
      const readyAt = sceneMotion.readyAt(
        pending.id,
        pending.created,
        now,
        pending.activity.operation,
      );
      if (readyAt > now) {
        next = Math.min(next, readyAt);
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
      if (
        sceneMotion.hasFrame(effect.id) ||
        effect.growing ||
        (effect.created && !effect.moving)
      )
        paint(effect, effect.to);
      const delegated = canTimeEffect(effect);
      const timedPlacement = delegated && effect.operation === 'edit';
      if (
        effect.moving &&
        (!timedPlacement || now >= effect.start + effect.duration)
      )
        sampleMovement(effect, now);
      if (!effect.working && !effect.removed) {
        const remaining = effect.expires - now;
        if (remaining < 150) effect.opacity = reduced() ? 1 : remaining / 150;
      }
      if (effect.moving && !timedPlacement) next = now;
      else if (!effect.working) {
        const fadeStart =
          effect.removed || reduced() ? effect.expires : effect.expires - 150;
        next = Math.min(
          next,
          delegated && fadeStart <= now ? effect.expires : fadeStart,
        );
      }
    }
    updateChrome();
    if (started !== undefined) {
      const durationMs = performance.now() - started;
      devTrace('design-agent.overlay-frame', () => ({
        intervalMs,
        durationMs,
        growing: Number.isFinite(nextSceneSample),
        pendingEffects: pendingEffects.size,
        effects: effects.size,
        workingFrames: workingFrames.size,
      }));
    }
    previousTickAt =
      Number.isFinite(next) && started !== undefined ? now : null;
    wake(next);
  };
  const wake = (at = -Infinity) => {
    if (disposed || hidden || raf !== null || at >= scheduledAt) return;
    cancelTimer();
    const delay = at - performance.now();
    if (delay <= 0) {
      raf = requestAnimationFrame((now) =>
        measureDevWork(
          'agent.animation.tick',
          () => tick(now),
          () => ({
            pending: pendingEffects.size,
            effects: effects.size,
            callbackDelayMs: performance.now() - now,
          }),
        ),
      );
    } else {
      scheduledAt = at;
      timer = setTimeout(() => {
        timer = null;
        scheduledAt = Infinity;
        wake();
      }, delay);
    }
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
    const at = sceneMotion.readyAt(
      id,
      created,
      performance.now(),
      activity.operation,
    );
    if (!reduced() && at > performance.now()) {
      if (pendingEffects.has(key) || pendingEffects.size < 128) {
        measureDevWork(
          `agent.animation.effect-deferred.${activity.operation}`,
          () =>
            pendingEffects.set(key, {
              activity,
              id,
              from,
              to,
              removed,
              created,
            }),
          () => ({
            plannedWaitMs: Math.max(0, at - performance.now()),
            pending: pendingEffects.size,
          }),
        );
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
      animationId: `effect:${activity.operation}:${++effectCounter}`,
      animationStart: now,
      opacity: 1,
      operation: activity.operation,
      preview: activity.previewGeometry !== undefined,
      created,
      receipt: activity.receipt,
      displayed: from,
      growing: false,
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
    measureDevWork(
      `agent.animation.effect-prepared.${activity.operation}`,
      () => paint(effect, duration ? from : to),
      () => ({ created, removed, durationMs: duration }),
    );
    wake();
    return effect;
  };
  const update = (publishChrome = true) => {
    if (disposed || updating) return;
    appliedActivityRefreshPending = false;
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
            latestRow !== canvasReceiptKey(activity.receipt)
          ) {
            source.store.consume(activity.key);
            continue;
          }
          const previous = activity.receipt
            ? before.get(canvasReceiptKey(activity.receipt))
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
          if (activity.receipt)
            before.delete(canvasReceiptKey(activity.receipt));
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
      if (publishChrome) updateChrome();
    } finally {
      updating = false;
    }
  };
  // An edit whose target moves while it settles slides from what it displays.
  const retime = (effect: Effect, q: CanvasQuad) => {
    if (
      same(effect.to, q) ||
      effect.working ||
      effect.operation !== 'edit' ||
      effect.created ||
      performance.now() >= effect.settleDeadline
    )
      return;
    if (effect.moving && canTimeEffect(effect))
      sampleMovement(effect, performance.now());
    effect.from = effect.displayed;
    effect.start = performance.now();
    effect.duration = reduced() ? 0 : 600;
    effect.expires = Math.min(
      effect.settleDeadline,
      effect.start + effect.duration + 550,
    );
    effect.moving = effect.duration > 0;
    wake();
  };
  const updateGeometry = (publishChrome = true) => {
    beginGeometryRead();
    const started = getDevTraceStore() ? performance.now() : undefined;
    rebindPage();
    if (!reduced() && !hidden) {
      const now = performance.now();
      sceneMotion.geometryChanged(now);
      if (publishChrome) wake(sceneMotion.paint(now));
    }
    for (const effect of effects.values()) {
      if (
        effect.preview ||
        effect.removed ||
        (effect.receipt &&
          latestRow !== null &&
          canvasReceiptKey(effect.receipt) !== latestRow &&
          !sceneMotion.hasFrame(effect.id))
      )
        continue;
      const q = source.getGeometry(effect.id);
      if (!q) continue;
      retime(effect, q);
      effect.to = q;
      if (!effect.moving) paint(effect, q);
    }
    update(publishChrome);
    if (started !== undefined && (latestRow !== null || effects.size > 0)) {
      const durationMs = performance.now() - started;
      devTrace('design-agent.overlay-geometry', () => ({
        durationMs,
        effects: effects.size,
        workingFrames: workingFrames.size,
      }));
    }
  };
  const offCanonical = source.subscribeCanonical((event) => {
    if (event.phase === 'abandoned') {
      // A commit that stopped midway presents nothing more: drop its state.
      const key = canvasReceiptKey(event);
      before.delete(key);
      for (const [id, { activity }] of pendingEffects)
        if (activity.receipt && canvasReceiptKey(activity.receipt) === key)
          pendingEffects.delete(id);
      for (const effect of [...effects.values()])
        if (effect.receipt && canvasReceiptKey(effect.receipt) === key)
          remove(effect);
      sceneMotion.canonical(event, performance.now());
      imageReveal.canonical(event, hidden);
      return;
    }
    rebindPage();
    const refreshAppliedGeometry =
      event.phase === 'applied' && pendingGeometryRead !== null;
    if (refreshAppliedGeometry) beginGeometryRead();
    latestRow = canvasReceiptKey(event);
    if (event.phase === 'before' && event.author?.kind !== 'agent') {
      for (const [key, { activity }] of pendingEffects)
        if (
          activity.receipt &&
          canvasReceiptKey(activity.receipt) !== latestRow
        )
          pendingEffects.delete(key);
    }
    for (const effect of [...effects.values()])
      if (
        effect.receipt &&
        canvasReceiptKey(effect.receipt) !== latestRow &&
        !sceneMotion.hasFrame(effect.id)
      )
        remove(effect);
    const oldGeometry =
      event.phase === 'before' &&
      event.delivery !== 'backfill' &&
      event.author?.kind === 'agent'
        ? measureDevWork('agent.animation.capture-old-geometry', () =>
            source.captureGeometry(),
          )
        : undefined;
    if (oldGeometry) before.set(canvasReceiptKey(event), oldGeometry);
    if (!reduced() && !hidden) {
      const now = performance.now();
      sceneMotion.canonical(event, now, oldGeometry);
      wake(sceneMotion.paint(now));
    }
    measureDevWork('agent.animation.image-reveal', () =>
      imageReveal.canonical(event, hidden),
    );
    if (event.phase === 'applied') {
      for (const effect of [...effects.values()]) {
        if (
          sceneMotion.readyAt(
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
          const q = source.getGeometry(effect.id);
          // This receipt consumed the geometry read updateGeometry would have made.
          if (refreshAppliedGeometry && q && !effect.preview && !effect.removed)
            retime(effect, q);
          if (sceneMotion.hasFrame(effect.id)) effect.moving = false;
          effect.to = q ?? effect.to;
          paint(effect, effect.to);
        }
      }
      // A board the renderer grows needs no JS samples; only fallback growth does.
      if (sceneMotion.frameIds().some((id) => !sceneMotion.rendererGrows(id)))
        wake();
      // The receipt can publish activity immediately after presentation. Let
      // that update collect working targets, or collect them before the next paint.
      if (refreshAppliedGeometry && !appliedActivityRefreshPending) {
        appliedActivityRefreshPending = true;
        queueMicrotask(() => {
          if (appliedActivityRefreshPending)
            measureDevWork('agent.animation.activity-update', update);
        });
      }
      updateChrome();
    }
  });
  const offStore = source.store.subscribe(() =>
    measureDevWork('agent.animation.activity-update', update),
  );
  const offGeometry = source.subscribeGeometry((origin, beginRead) => {
    pendingGeometryRead = beginRead;
    if (origin === 'canonical') {
      // Several CRDT parts can land between paints. Only their final geometry
      // can be displayed, so keep their observer work to a single invalidation.
      wake();
      return;
    }
    measureDevWork('agent.animation.geometry-update', updateGeometry);
  });
  const offFrameLabels = source.subscribeFrameLabels?.(() => {
    // A camera update can republish every container label while all agent placements stay fixed.
    if (updateLoaders()) publish();
  });
  const refreshRenderer = () => {
    rebindPage();
    const now = performance.now();
    for (const effect of effects.values()) {
      if (now >= effect.expires) {
        remove(effect);
        continue;
      }
      if (effect.moving) sampleMovement(effect, now);
      else if (sceneMotion.hasFrame(effect.id)) paint(effect, effect.to);
      if (!effect.working && !effect.removed && effect.expires - now < 150)
        effect.opacity = reduced() ? 1 : (effect.expires - now) / 150;
    }
    if (!reduced() && !hidden) wake(sceneMotion.paint(now, true));
    update();
    if (effects.size || pendingEffects.size) wake();
  };
  const offRenderer = source.subscribeRenderer?.(() => {
    // Rebuild for this port's capabilities from the original activity clock.
    animations.clearPage();
    refreshRenderer();
  });
  const offTints = source.subscribeTints?.(publish);
  const onVisibility = () => {
    hidden = documentIsHidden();
    if (hidden) {
      source.setWorkingFrames([]);
      imageReveal.clear();
      sceneMotion.clear();
      pendingEffects.clear();
      cancelWake();
      for (const effect of [...effects.values()])
        if (!effect.working) remove(effect);
    } else {
      if (pendingGeometryRead) updateGeometry();
      else update();
      wake();
    }
    publish();
  };
  const onMotion = () => {
    if (reduced()) sceneMotion.clear();
    for (const effect of effects.values()) {
      effect.moving = false;
      paint(effect, effect.to);
    }
    wake();
  };
  const onInteract = () => {
    // Release queued visual effects immediately along with the content.
    const released = sceneMotion.clear();
    if (released) {
      for (const effect of effects.values())
        if (effect.growing) paint(effect, effect.to);
      updateChrome();
    }
    if (released || pendingEffects.size) wake();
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
    cancelWake();
    pendingGeometryRead = null;
    appliedActivityRefreshPending = false;
    offStore();
    offGeometry();
    offRenderer?.();
    offTints?.();
    offFrameLabels?.();
    offCanonical();
    imageReveal.clear();
    sceneMotion.clear();
    pendingEffects.clear();
    document.removeEventListener('pointerdown', onInteract, true);
    document.removeEventListener('keydown', onInteract, true);
    document.removeEventListener('visibilitychange', onVisibility);
    media?.removeEventListener('change', onMotion);
    cache.dispose();
    effects.clear();
    workingFrames.clear();
    source.setWorkingFrames([]);
    animations.dispose();
  };
}
