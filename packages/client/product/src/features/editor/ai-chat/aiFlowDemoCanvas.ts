import {
  buildTextDocFragment,
  createNode,
  type BaseNode,
} from '@repo/engine/nodes';
import type { LocalScene } from '@repo/engine/scene';
import { uniformValue } from '@repo/shared';
import { getCanvasVisibleRect } from '@/features/editor/core/stores/canvasViewportSize';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { insertNode } from '@/features/editor/core/operations/insertNode';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { getCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { resolveScenePageId } from '@/features/editor/core/engine/scenePage';
import { requireGraph } from '@/features/editor/core/stores/scene';
import {
  PROPERTIES_PANEL_DEFAULT_WIDTH,
  WORK_SURFACE_GUTTER,
} from '@/shared/app-shell';
import {
  aiFlowMotionDuration,
  runAiFlowMotion,
  type AiFlowMotionInput,
} from './aiFlowDemoMotion';
import type {
  AiFlowCursorPoint,
  AiFlowDemoCanvasPlayback,
  AiFlowDemoCanvasSession,
  AiFlowDemoCanvasSessionDescriptor,
} from './aiFlowDemoRun';

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface Color {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

interface CopyLine {
  readonly text: string;
  readonly size: number;
  readonly weight: number;
  readonly color: string;
  readonly spacing?: number;
}

interface AppGeometry {
  readonly scale: number;
  readonly root: Box;
  readonly sidebar: Box;
  readonly workspace: Box;
  readonly activeNav: Box;
  readonly statusPill: Box;
  readonly launchCard: Box;
  readonly teamCard: Box;
  readonly activityCard: Box;
}

const AGENT_INDEX = { layout: 0, content: 1, visual: 2 } as const;

const PALETTE = {
  ink: { r: 0.09, g: 0.125, b: 0.2, a: 1 },
  canvas: { r: 0.965, g: 0.972, b: 0.988, a: 1 },
  surface: { r: 1, g: 1, b: 1, a: 1 },
  cobalt: { r: 0.27, g: 0.39, b: 0.9, a: 1 },
  coral: { r: 1, g: 0.42, b: 0.3, a: 1 },
  mint: { r: 0.25, g: 0.76, b: 0.63, a: 1 },
  line: { r: 0.88, g: 0.9, b: 0.95, a: 1 },
} as const;

function filled(color: Color) {
  return {
    fills: [
      {
        paint: { type: 'solid' as const, color },
        opacity: 1,
        visible: true,
      },
    ],
  };
}

function named(node: BaseNode, id: string, name: string): BaseNode {
  node.id = id;
  node.name = name;
  return node;
}

function createFrameNode(
  id: string,
  name: string,
  box: Box,
  color: Color,
  radius: number,
  options: Readonly<{ shadow?: boolean; stroke?: boolean }> = {},
): BaseNode {
  return named(
    createNode('frame', {
      transform: { ...box, rotation: 0 },
      children: { clipContent: true },
      fills: filled(color),
      cornerRadius: { cornerRadius: uniformValue(radius) },
      ...(options.stroke
        ? {
            strokes: {
              strokes: [
                {
                  paint: { type: 'solid' as const, color: PALETTE.line },
                  weight: uniformValue(1),
                  opacity: 1,
                  position: 'inside' as const,
                  visible: true,
                },
              ],
            },
          }
        : {}),
      ...(options.shadow
        ? {
            effects: {
              effects: [
                {
                  type: 'dropShadow' as const,
                  visible: true,
                  color: { r: 0.08, g: 0.11, b: 0.22, a: 0.14 },
                  offset: { x: 0, y: 16 },
                  radius: 36,
                  spread: -8,
                },
              ],
            },
          }
        : {}),
    }),
    id,
    name,
  );
}

function createRectNode(
  id: string,
  name: string,
  box: Box,
  color: Color,
  radius: number,
): BaseNode {
  return named(
    createNode('rect', {
      transform: { ...box, rotation: 0 },
      fills: filled(color),
      cornerRadius: { cornerRadius: uniformValue(radius) },
    }),
    id,
    name,
  );
}

function createEllipseNode(
  id: string,
  name: string,
  box: Box,
  color: Color,
): BaseNode {
  return named(
    createNode('ellipse', {
      transform: { ...box, rotation: 0 },
      fills: filled(color),
    }),
    id,
    name,
  );
}

function createTextNode(
  id: string,
  name: string,
  box: Box,
  lines: readonly CopyLine[],
): BaseNode {
  return named(
    createNode('text', {
      transform: { ...box, rotation: 0 },
      text: {
        autoResize: 'fixed',
        verticalAlign: 'top',
        textTruncation: 'none',
        maxLines: null,
        leadingTrim: 'none',
        hangingPunctuation: false,
        hangingList: false,
        doc: buildTextDocFragment(
          lines.map((line) => ({
            ...(line.spacing === undefined
              ? {}
              : { attrs: { paragraphSpacing: line.spacing } }),
            runs: [
              {
                text: line.text,
                marks: [
                  { type: 'fontFamily', attrs: { value: 'Inter' } },
                  { type: 'fontWeight', attrs: { value: line.weight } },
                  { type: 'fontSize', attrs: { value: line.size } },
                  { type: 'lineHeight', attrs: { value: line.size * 1.28 } },
                  { type: 'color', attrs: { value: line.color } },
                ],
              },
            ],
          })),
        ),
      },
    }),
    id,
    name,
  );
}

function createAppGeometry(
  centerX: number,
  centerY: number,
  visibleWorldWidth: number,
  visibleWorldHeight: number,
): AppGeometry {
  const scale = Math.max(
    0.5,
    Math.min(
      1,
      (visibleWorldWidth - 40) / 720,
      (visibleWorldHeight - 40) / 460,
    ),
  );
  const s = (value: number) => value * scale;
  const width = s(720);
  const height = s(460);
  return {
    scale,
    root: {
      x: centerX - width / 2,
      y: centerY - height / 2,
      width,
      height,
    },
    sidebar: { x: 0, y: 0, width: s(150), height },
    workspace: { x: s(150), y: 0, width: s(570), height },
    activeNav: { x: s(16), y: s(92), width: s(118), height: s(38) },
    statusPill: { x: s(432), y: s(34), width: s(106), height: s(30) },
    launchCard: { x: s(32), y: s(116), width: s(320), height: s(310) },
    teamCard: { x: s(370), y: s(116), width: s(168), height: s(142) },
    activityCard: { x: s(370), y: s(276), width: s(168), height: s(150) },
  };
}

function appIds(compositionId: string) {
  return {
    root: compositionId,
    sidebar: `${compositionId}-sidebar`,
    workspace: `${compositionId}-workspace`,
    activeNav: `${compositionId}-active-nav`,
    statusPill: `${compositionId}-status-pill`,
    launchCard: `${compositionId}-launch-card`,
    teamCard: `${compositionId}-team-card`,
    activityCard: `${compositionId}-activity-card`,
  } as const;
}

let canonicalMutationTail: Promise<void> = Promise.resolve();

type RunMotion = (input: AiFlowMotionInput) => Promise<void>;

interface AiFlowDemoCanvasOptions {
  readonly runMotion?: RunMotion;
  readonly pause?: (delayMs: number, signal: AbortSignal) => Promise<void>;
}

interface CanvasElementStep {
  readonly parentId: string | null;
  readonly node: BaseNode;
  readonly worldBox: Box;
}

const ELEMENT_SETTLE_MS = 1_080;

class AiFlowPageChangedError extends Error {
  constructor() {
    super('AI flow target page changed');
    this.name = 'AiFlowPageChangedError';
  }
}

function abortError(): Error {
  const error = new Error('AI flow canvas playback aborted');
  error.name = 'AbortError';
  return error;
}

function pause(delayMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    const onAbort = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      reject(abortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function waitForPage(pageId: string, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(abortError());
  if (useActivePageStore.getState().activePageId === pageId)
    return Promise.resolve();
  return new Promise((resolve, reject) => {
    const unsubscribe = useActivePageStore.subscribe((state) => {
      if (state.activePageId !== pageId) return;
      cleanup();
      resolve();
    });
    const onAbort = () => {
      cleanup();
      reject(abortError());
    };
    const cleanup = () => {
      unsubscribe();
      signal.removeEventListener('abort', onAbort);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function queueCanonicalMutation<T>(mutation: () => Promise<T>): Promise<T> {
  const next = canonicalMutationTail.then(mutation, mutation);
  canonicalMutationTail = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export function createAiFlowDemoCanvasSession(
  descriptor: AiFlowDemoCanvasSessionDescriptor,
  options: AiFlowDemoCanvasOptions = {},
): AiFlowDemoCanvasSession {
  const graph = requireGraph();
  const doc = getCurrentDoc();
  const pageId = doc
    ? resolveScenePageId(doc, graph, useActivePageStore.getState().activePageId)
    : undefined;
  if (!pageId) throw new Error('AI flow requires an active canvas page');

  const visible = getCanvasVisibleRect();
  const viewport = useViewportStore.getState();
  const floatingModulesInset = Math.min(
    PROPERTIES_PANEL_DEFAULT_WIDTH + WORK_SURFACE_GUTTER * 2,
    visible.width * 0.45,
  );
  const clearVisibleWidth = visible.width - floatingModulesInset;
  const centerX =
    (visible.x + floatingModulesInset + clearVisibleWidth / 2 - viewport.x) /
    viewport.scale;
  const centerY =
    (visible.y + visible.height / 2 - viewport.y) / viewport.scale;
  const geometry = createAppGeometry(
    centerX,
    centerY,
    clearVisibleWidth / viewport.scale,
    visible.height / viewport.scale,
  );
  const ids = appIds(descriptor.compositionId);
  const s = (value: number) => value * geometry.scale;
  const primaryBox: Box =
    descriptor.subagent.id === 'layout'
      ? geometry.root
      : descriptor.subagent.id === 'content'
        ? {
            x: geometry.root.x + geometry.workspace.x + s(32),
            y: geometry.root.y + s(30),
            width: s(360),
            height: s(60),
          }
        : {
            x: geometry.root.x + geometry.workspace.x + geometry.launchCard.x,
            y: geometry.root.y + geometry.launchCard.y,
            width: geometry.launchCard.width,
            height: geometry.launchCard.height,
          };
  const agentIndex = AGENT_INDEX[descriptor.subagent.id];
  const owner = Symbol(
    `ai-flow-${descriptor.taskId}-${descriptor.subagent.id}`,
  );
  const scenes = new Set<LocalScene>();
  const motion = options.runMotion ?? runAiFlowMotion;
  const wait = options.pause ?? pause;
  let cursorPoint: AiFlowCursorPoint = Object.freeze({
    x: primaryBox.x - 48 - agentIndex * 18,
    y: primaryBox.y - 36 + agentIndex * 12,
  });
  let cursorTilt = 0;
  let disposed = false;

  const assertRunning = (signal: AbortSignal) => {
    if (disposed || signal.aborted) throw abortError();
  };

  const currentCapability = () => {
    const scene = getCurrentLocalScene();
    if (!scene) throw new Error('AI flow canvas overlay is unavailable');
    scenes.add(scene);
    return scene.forOwner(owner);
  };

  const publish = (
    playback: AiFlowDemoCanvasPlayback,
    point: AiFlowCursorPoint,
    phase: 'moving' | 'pressed' | 'dragging' | 'released',
    tilt = cursorTilt,
  ) => {
    cursorPoint = Object.freeze({ ...point });
    cursorTilt = tilt;
    playback.publishCursor({
      point: cursorPoint,
      phase,
      tilt: cursorTilt,
      visible: true,
    });
  };

  const animate = async (
    playback: AiFlowDemoCanvasPlayback,
    to: AiFlowCursorPoint,
    phase: 'moving' | 'dragging',
    onFrame?: (point: AiFlowCursorPoint, progress: number) => void,
  ) => {
    const from = cursorPoint;
    await motion({
      from,
      to,
      durationMs: aiFlowMotionDuration(from, to),
      path: phase === 'dragging' ? 'direct' : 'natural',
      signal: playback.signal,
      onFrame: (point, progress, dynamics) => {
        onFrame?.(point, progress);
        publish(playback, point, phase, dynamics?.tilt ?? 0);
      },
    });
  };

  const withActivePage = async <T>(
    playback: AiFlowDemoCanvasPlayback,
    action: (assertPage: () => void) => Promise<T>,
  ): Promise<T> => {
    while (true) {
      assertRunning(playback.signal);
      await waitForPage(pageId, playback.signal);
      let pageChanged = false;
      const unsubscribe = useActivePageStore.subscribe((state) => {
        if (state.activePageId !== pageId) pageChanged = true;
      });
      const assertPage = () => {
        assertRunning(playback.signal);
        if (pageChanged) throw new AiFlowPageChangedError();
      };
      try {
        return await action(assertPage);
      } catch (error) {
        if (!(error instanceof AiFlowPageChangedError)) throw error;
        for (const scene of scenes) scene.releaseOwner(owner);
      } finally {
        unsubscribe();
      }
    }
  };

  const insertPreparedNode = async (
    parentId: string | null,
    node: BaseNode,
  ): Promise<BaseNode> => {
    const existing = graph.getNode(node.id);
    if (existing) return existing;
    const result = await insertNode({
      parentId,
      node: {
        id: node.id,
        type: node.type,
        name: node.name,
        components: node.components,
      },
    });
    if (!result.ok) {
      throw new Error(result.error?.message ?? 'Could not update the canvas');
    }
    return graph.getNode(node.id) ?? node;
  };

  const waitForGraphNode = (
    nodeId: string,
    signal: AbortSignal,
  ): Promise<void> => {
    if (graph.getNode(nodeId)) return Promise.resolve();
    if (signal.aborted) return Promise.reject(abortError());
    return new Promise((resolve, reject) => {
      const unsubscribe = graph.subscribeNode(nodeId, (node) => {
        if (!node) return;
        cleanup();
        resolve();
      });
      const onAbort = () => {
        cleanup();
        reject(abortError());
      };
      const cleanup = () => {
        unsubscribe();
        signal.removeEventListener('abort', onAbort);
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });
  };

  const translateBox = (box: Box, x: number, y: number): Box => ({
    ...box,
    x: x + box.x,
    y: y + box.y,
  });
  const inRoot = (box: Box): Box =>
    translateBox(box, geometry.root.x, geometry.root.y);
  const inSidebar = (box: Box): Box =>
    translateBox(
      box,
      geometry.root.x + geometry.sidebar.x,
      geometry.root.y + geometry.sidebar.y,
    );
  const inWorkspace = (box: Box): Box =>
    translateBox(
      box,
      geometry.root.x + geometry.workspace.x,
      geometry.root.y + geometry.workspace.y,
    );
  const inLaunchCard = (box: Box): Box =>
    translateBox(
      box,
      geometry.root.x + geometry.workspace.x + geometry.launchCard.x,
      geometry.root.y + geometry.workspace.y + geometry.launchCard.y,
    );
  const inTeamCard = (box: Box): Box =>
    translateBox(
      box,
      geometry.root.x + geometry.workspace.x + geometry.teamCard.x,
      geometry.root.y + geometry.workspace.y + geometry.teamCard.y,
    );
  const inActivityCard = (box: Box): Box =>
    translateBox(
      box,
      geometry.root.x + geometry.workspace.x + geometry.activityCard.x,
      geometry.root.y + geometry.workspace.y + geometry.activityCard.y,
    );

  const layoutSteps = (): readonly CanvasElementStep[] => {
    return [
      {
        parentId: null,
        node: createFrameNode(
          ids.root,
          'Flow demo — Orbit workspace',
          geometry.root,
          PALETTE.canvas,
          s(28),
          { shadow: true, stroke: true },
        ),
        worldBox: geometry.root,
      },
      {
        parentId: ids.root,
        node: createFrameNode(
          ids.sidebar,
          'Orbit — Sidebar',
          geometry.sidebar,
          PALETTE.ink,
          0,
        ),
        worldBox: inRoot(geometry.sidebar),
      },
      {
        parentId: ids.root,
        node: createFrameNode(
          ids.workspace,
          'Orbit — Workspace',
          geometry.workspace,
          PALETTE.canvas,
          0,
        ),
        worldBox: inRoot(geometry.workspace),
      },
      {
        parentId: ids.workspace,
        node: createFrameNode(
          ids.launchCard,
          'Orbit — Launch week',
          geometry.launchCard,
          PALETTE.surface,
          s(20),
          { stroke: true },
        ),
        worldBox: inWorkspace(geometry.launchCard),
      },
      {
        parentId: ids.workspace,
        node: createFrameNode(
          ids.teamCard,
          'Orbit — Team pulse',
          geometry.teamCard,
          PALETTE.surface,
          s(20),
          { stroke: true },
        ),
        worldBox: inWorkspace(geometry.teamCard),
      },
      {
        parentId: ids.workspace,
        node: createFrameNode(
          ids.activityCard,
          'Orbit — Recent activity',
          geometry.activityCard,
          PALETTE.surface,
          s(20),
          { stroke: true },
        ),
        worldBox: inWorkspace(geometry.activityCard),
      },
    ];
  };

  const contentSteps = (): readonly CanvasElementStep[] => {
    const brandBox = { x: s(24), y: s(26), width: s(102), height: s(34) };
    const navigationBox = {
      x: s(30),
      y: s(102),
      width: s(94),
      height: s(190),
    };
    const workspaceLabelBox = {
      x: s(24),
      y: s(398),
      width: s(104),
      height: s(38),
    };
    const headerBox = { x: s(32), y: s(28), width: s(360), height: s(66) };
    const statusLabelBox = {
      x: s(450),
      y: s(42),
      width: s(72),
      height: s(18),
    };
    const launchCopyBox = {
      x: s(24),
      y: s(22),
      width: s(268),
      height: s(76),
    };
    const milestones = [
      { label: 'Client preview', y: 112 },
      { label: 'QA and accessibility', y: 167 },
      { label: 'Publish handoff', y: 222 },
    ] as const;
    const teamCopyBox = {
      x: s(20),
      y: s(20),
      width: s(128),
      height: s(66),
    };
    const activityCopyBox = {
      x: s(20),
      y: s(18),
      width: s(128),
      height: s(112),
    };
    return [
      {
        parentId: ids.sidebar,
        node: createTextNode(`${ids.root}-brand`, 'Orbit — Brand', brandBox, [
          { text: 'Orbit', size: s(20), weight: 750, color: '#FFFFFF' },
        ]),
        worldBox: inSidebar(brandBox),
      },
      {
        parentId: ids.sidebar,
        node: createTextNode(
          `${ids.root}-navigation`,
          'Orbit — Navigation labels',
          navigationBox,
          [
            {
              text: 'Home',
              size: s(13),
              weight: 650,
              color: '#FFFFFF',
              spacing: s(24),
            },
            {
              text: 'Projects',
              size: s(13),
              weight: 500,
              color: '#9BA6BE',
              spacing: s(24),
            },
            {
              text: 'Calendar',
              size: s(13),
              weight: 500,
              color: '#9BA6BE',
              spacing: s(24),
            },
            { text: 'Team', size: s(13), weight: 500, color: '#9BA6BE' },
          ],
        ),
        worldBox: inSidebar(navigationBox),
      },
      {
        parentId: ids.sidebar,
        node: createTextNode(
          `${ids.root}-workspace-label`,
          'Orbit — Workspace label',
          workspaceLabelBox,
          [
            {
              text: 'STUDIO NORTH',
              size: s(9),
              weight: 700,
              color: '#727F9A',
              spacing: s(5),
            },
            {
              text: '8 active projects',
              size: s(11),
              weight: 500,
              color: '#FFFFFF',
            },
          ],
        ),
        worldBox: inSidebar(workspaceLabelBox),
      },
      {
        parentId: ids.workspace,
        node: createTextNode(
          `${ids.root}-header`,
          'Orbit — Header',
          headerBox,
          [
            {
              text: 'THURSDAY · 27 AUG',
              size: s(10),
              weight: 750,
              color: '#7A859E',
              spacing: s(8),
            },
            {
              text: 'Studio pulse',
              size: s(29),
              weight: 700,
              color: '#172033',
            },
          ],
        ),
        worldBox: inWorkspace(headerBox),
      },
      {
        parentId: ids.workspace,
        node: createTextNode(
          `${ids.root}-status-label`,
          'Orbit — Status label',
          statusLabelBox,
          [{ text: 'On track', size: s(11), weight: 700, color: '#FFFFFF' }],
        ),
        worldBox: inWorkspace(statusLabelBox),
      },
      {
        parentId: ids.launchCard,
        node: createTextNode(
          `${ids.root}-launch-copy`,
          'Orbit — Launch week copy',
          launchCopyBox,
          [
            {
              text: 'CURRENT SPRINT',
              size: s(9),
              weight: 750,
              color: '#7A859E',
              spacing: s(8),
            },
            {
              text: 'Launch week',
              size: s(23),
              weight: 700,
              color: '#172033',
              spacing: s(7),
            },
            {
              text: 'Three handoffs left before Friday.',
              size: s(11),
              weight: 500,
              color: '#69758E',
            },
          ],
        ),
        worldBox: inLaunchCard(launchCopyBox),
      },
      ...milestones.map((milestone, index) => {
        const box = {
          x: s(58),
          y: s(milestone.y),
          width: s(224),
          height: s(24),
        };
        return {
          parentId: ids.launchCard,
          node: createTextNode(
            `${ids.root}-milestone-label-${index + 1}`,
            `Orbit — ${milestone.label}`,
            box,
            [
              {
                text: milestone.label,
                size: s(13),
                weight: 650,
                color: '#172033',
              },
            ],
          ),
          worldBox: inLaunchCard(box),
        };
      }),
      {
        parentId: ids.teamCard,
        node: createTextNode(
          `${ids.root}-team-copy`,
          'Orbit — Team copy',
          teamCopyBox,
          [
            {
              text: 'Team pulse',
              size: s(16),
              weight: 700,
              color: '#172033',
              spacing: s(8),
            },
            {
              text: '4 people in focus',
              size: s(10),
              weight: 500,
              color: '#69758E',
            },
          ],
        ),
        worldBox: inTeamCard(teamCopyBox),
      },
      {
        parentId: ids.activityCard,
        node: createTextNode(
          `${ids.root}-activity-copy`,
          'Orbit — Activity copy',
          activityCopyBox,
          [
            {
              text: 'Recent activity',
              size: s(15),
              weight: 700,
              color: '#172033',
              spacing: s(15),
            },
            {
              text: 'Maya shared the preview',
              size: s(9),
              weight: 550,
              color: '#56627A',
              spacing: s(16),
            },
            {
              text: 'Noah closed QA review',
              size: s(9),
              weight: 550,
              color: '#56627A',
            },
          ],
        ),
        worldBox: inActivityCard(activityCopyBox),
      },
    ];
  };

  const visualSteps = (): readonly CanvasElementStep[] => {
    const focusStripeBox = {
      x: 0,
      y: 0,
      width: s(6),
      height: geometry.launchCard.height,
    };
    const timelineBox = {
      x: s(31),
      y: s(119),
      width: s(3),
      height: s(128),
    };
    const milestones = [
      { y: 112, color: PALETTE.mint },
      { y: 167, color: PALETTE.cobalt },
      { y: 222, color: PALETTE.coral },
    ] as const;
    const avatars = [PALETTE.cobalt, PALETTE.coral, PALETTE.mint] as const;
    return [
      {
        parentId: ids.sidebar,
        node: createRectNode(
          ids.activeNav,
          'Orbit — Active navigation',
          geometry.activeNav,
          { r: 1, g: 1, b: 1, a: 0.1 },
          s(12),
        ),
        worldBox: inSidebar(geometry.activeNav),
      },
      {
        parentId: ids.workspace,
        node: createRectNode(
          ids.statusPill,
          'Orbit — Sprint status',
          geometry.statusPill,
          PALETTE.mint,
          s(15),
        ),
        worldBox: inWorkspace(geometry.statusPill),
      },
      {
        parentId: ids.launchCard,
        node: createRectNode(
          `${ids.root}-focus-stripe`,
          'Orbit — Focus stripe',
          focusStripeBox,
          PALETTE.coral,
          0,
        ),
        worldBox: inLaunchCard(focusStripeBox),
      },
      {
        parentId: ids.launchCard,
        node: createRectNode(
          `${ids.root}-timeline`,
          'Orbit — Sprint timeline',
          timelineBox,
          PALETTE.line,
          s(2),
        ),
        worldBox: inLaunchCard(timelineBox),
      },
      ...milestones.map((milestone, index) => {
        const box = {
          x: s(24),
          y: s(milestone.y),
          width: s(17),
          height: s(17),
        };
        return {
          parentId: ids.launchCard,
          node: createEllipseNode(
            `${ids.root}-milestone-${index + 1}`,
            `Orbit — Milestone ${index + 1}`,
            box,
            milestone.color,
          ),
          worldBox: inLaunchCard(box),
        };
      }),
      ...avatars.map((color, index) => {
        const box = {
          x: s(20 + index * 31),
          y: s(91),
          width: s(27),
          height: s(27),
        };
        return {
          parentId: ids.teamCard,
          node: createEllipseNode(
            `${ids.root}-avatar-${index + 1}`,
            `Orbit — Teammate ${index + 1}`,
            box,
            color,
          ),
          worldBox: inTeamCard(box),
        };
      }),
      ...([PALETTE.coral, PALETTE.mint] as const).map((color, index) => {
        const box = {
          x: s(20),
          y: s(65 + index * 37),
          width: s(7),
          height: s(7),
        };
        return {
          parentId: ids.activityCard,
          node: createEllipseNode(
            `${ids.root}-activity-dot-${index + 1}`,
            `Orbit — Activity ${index + 1}`,
            box,
            color,
          ),
          worldBox: inActivityCard(box),
        };
      }),
    ];
  };

  const createStepGhost = (step: CanvasElementStep): BaseNode => ({
    ...step.node,
    id: `${step.node.id}-${descriptor.subagent.id}-ghost`,
    parentId: null,
    components: {
      ...step.node.components,
      transform: {
        ...step.worldBox,
        rotation: step.node.components.transform.rotation,
        width: 1,
        height: 1,
      },
    },
  });

  const createElement = async (
    playback: AiFlowDemoCanvasPlayback,
    step: CanvasElementStep,
  ): Promise<void> => {
    if (step.parentId) await waitForGraphNode(step.parentId, playback.signal);
    const start = Object.freeze({ x: step.worldBox.x, y: step.worldBox.y });
    const end = Object.freeze({
      x: step.worldBox.x + step.worldBox.width,
      y: step.worldBox.y + step.worldBox.height,
    });
    await withActivePage(playback, async (assertPage) => {
      const capability = currentCapability();
      const ghost = createStepGhost(step);
      try {
        await animate(playback, start, 'moving', () => assertPage());
        publish(playback, start, 'pressed');
        await wait(110, playback.signal);
        assertPage();
        capability.addGhost(ghost, null);
        await animate(playback, end, 'dragging', (point) => {
          assertPage();
          capability.overrideNode(ghost.id, {
            transform: {
              width: Math.max(1, point.x - start.x),
              height: Math.max(1, point.y - start.y),
            },
          });
        });
        publish(playback, end, 'released', 0);
        capability.remove(ghost.id);
        assertPage();
        await queueCanonicalMutation(async () => {
          assertPage();
          await insertPreparedNode(step.parentId, step.node);
        });
        await wait(ELEMENT_SETTLE_MS, playback.signal);
      } catch (error) {
        capability.clear();
        throw error;
      }
    });
  };

  const createAppPart = async (
    playback: AiFlowDemoCanvasPlayback,
  ): Promise<void> => {
    const steps =
      descriptor.subagent.id === 'layout'
        ? layoutSteps()
        : descriptor.subagent.id === 'content'
          ? contentSteps()
          : visualSteps();
    for (const step of steps) await createElement(playback, step);
  };

  return Object.freeze({
    async play(playback: AiFlowDemoCanvasPlayback): Promise<void> {
      assertRunning(playback.signal);
      await createAppPart(playback);
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const scene of scenes) scene.releaseOwner(owner);
      scenes.clear();
    },
  });
}
