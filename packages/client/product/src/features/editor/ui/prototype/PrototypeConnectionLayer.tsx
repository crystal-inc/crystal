import { useState } from 'react';
import type { Bounds } from '@repo/engine/geometry';
import type { SceneGraph } from '@repo/engine/scene';
import { isLockedOnCanvas, nodeSceneTarget } from '@repo/engine/scene';
import { useWindowEvent } from '@repo/shared/react';
import { AlertTriangle, Clock } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  useCanvasSurface,
  useHoveredId,
  usePropertiesPanelMode,
  usePresenting,
  usePrototypeCanvasMarks,
  usePrototypeConnect,
  usePrototypePlay,
  useSelectedIds,
  useSelectionActions,
  type CanvasSurface,
} from '@/features/editor/core/hooks';
import { usePrototypeNoodleFocus } from '@/features/editor/core/hooks/usePrototypeNoodleFocus';
import {
  connectHandlePoint,
  layoutConnectionRoutes,
  routeBetweenPoints,
  routeConnection,
  routeOffSurface,
  type ConnectionRoute,
} from '@/features/editor/core/prototype/connectionRoute';
import {
  mergeScreenConnections,
  worldBox,
  type PrototypeConnection,
} from '@/features/editor/core/prototype/collectPrototypeConnections';
import { canEditPrototypeOnCanvas } from '@/features/editor/core/operations/prototype/commitPrototype';
import type { PrototypeFocus } from '@/features/editor/core/stores/prototypeFocus';
import { ConnectDropMenu } from './ConnectDropMenu';
import {
  ConnectHandle,
  HANDLE_RADIUS,
  type ConnectDrop,
} from './ConnectHandle';
import { PrototypeFlowFlag } from './PrototypeFlowFlag';
import {
  NoodleChip,
  PrototypeNoodle,
  type NoodleEnd,
  type NoodleState,
} from './PrototypeNoodle';
import { projectBox, surfaceScale } from './prototypeSurfaceGeometry';

/** Labels of the actions drawn without a destination. */
const LOCAL_ACTION_LABELS = {
  back: 'Back',
  'close-overlay': 'Close overlay',
} as const;

/** Below this zoom the page's connections merge into one link per screen pair. */
export const MERGE_BELOW_SCALE = 0.25;
/** Above this many connections only the selection's are drawn. */
export const MANY_CONNECTIONS = 150;
/** An element smaller than this on screen (px) shows no labels. */
const MIN_LABELLED_SIZE = 12;
/** How far a broken connection reaches into empty space, in px. */
const BROKEN_REACH = 72;
/** How close to a kept hover handle the pointer may stray, in px. */
const HANDLE_SLACK = 6;

/**
 * Prototype connections over one canvas view, drawn only while the panel's
 * Prototype tab is on: a noodle from each interaction's element to the screen
 * it leads to (dashed in the danger colour when that screen is gone), a label
 * beside an element that goes back or closes an overlay, and a Start flag
 * over each screen that starts a flow. Noodles tied to the selection (leaving
 * or entering it) are drawn full, the rest recede; a noodle clicked is the
 * focused interaction. A handle on the selected or hovered layer draws a new
 * connection. Zoomed out, connections merge into one link per pair of screens.
 *
 * Only the handles, flags, labels and noodle bands take the pointer;
 * everywhere else the canvas does. Nothing is drawn while the canvas is
 * presented: playing shows the design alone.
 */
export function PrototypeConnectionLayer() {
  const { mode } = usePropertiesPanelMode();
  const presenting = usePresenting();
  if (mode !== 'prototype' || presenting) return null;
  return <ConnectionSurface />;
}

function ConnectionSurface() {
  const canvas = useCanvasSurface();
  if (!canvas.graph) return null;
  return <ConnectionGraphSurface canvas={canvas} graph={canvas.graph} />;
}

function ConnectionGraphSurface({
  canvas,
  graph,
}: {
  canvas: CanvasSurface;
  graph: SceneGraph;
}) {
  const marks = usePrototypeCanvasMarks(graph);
  const selectedIds = useSelectedIds();
  const { select } = useSelectionActions();
  const { play } = usePrototypePlay();
  const { focused, focusNoodle } = usePrototypeNoodleFocus();
  const connect = usePrototypeConnect();
  const sources = useConnectSources(graph, canvas, selectedIds);
  const [hoveredNoodle, setHoveredNoodle] = useState<string | null>(null);
  const [dropMenu, setDropMenu] = useState<{
    sourceId: string;
    x: number;
    y: number;
  } | null>(null);

  const toRect = (box: Bounds) => projectBox(canvas, box);
  const merged = surfaceScale(canvas) < MERGE_BELOW_SCALE;
  const many = marks.connections.length > MANY_CONNECTIONS;
  const isFocused = (c: PrototypeConnection) =>
    focused !== null &&
    focused.nodeId === c.sourceId &&
    focused.interactionId === c.interactionId;
  const tiedToSelection = (c: PrototypeConnection) =>
    selectedIds.has(c.sourceId) ||
    selectedIds.has(c.sourceScreenId) ||
    (c.targetId !== null && selectedIds.has(c.targetId));
  const stateOf = (c: PrototypeConnection): NoodleState =>
    isFocused(c) ? 'focused' : tiedToSelection(c) ? 'emphasized' : 'rest';
  const shown = many
    ? marks.connections.filter((c) => tiedToSelection(c) || isFocused(c))
    : marks.connections;
  const nameOf = (id: string | null) =>
    id === null ? '' : (graph.getNode(id)?.name ?? id);

  const onDrop = (sourceId: string, drop: ConnectDrop) => {
    if (drop.kind === 'empty') {
      setDropMenu({ sourceId, x: drop.clientX, y: drop.clientY });
      return;
    }
    void connect({
      sourceId,
      targetFrameId: drop.targetId,
      forceOverlay: drop.forceOverlay,
    }).then(
      (created) =>
        created &&
        focusNoodle({ nodeId: sourceId, interactionId: created.interactionId }),
    );
  };

  return (
    <div
      className='pointer-events-none absolute inset-0 overflow-hidden'
      style={{ zIndex: 37 }}
      data-prototype-layer
    >
      {merged ? (
        <MergedLinks
          canvas={canvas}
          connections={shown}
          selectedIds={selectedIds}
          hovered={hoveredNoodle}
          onHover={setHoveredNoodle}
          nameOf={nameOf}
          onFocus={focusNoodle}
        />
      ) : (
        <ConnectionNoodles
          canvas={canvas}
          connections={shown}
          stateOf={stateOf}
          hovered={hoveredNoodle}
          onHover={setHoveredNoodle}
          nameOf={nameOf}
          onFocus={focusNoodle}
        />
      )}
      {!merged && (
        <LocalActionLabels
          connections={shown}
          toRect={toRect}
          stateOf={stateOf}
          onFocus={focusNoodle}
        />
      )}
      {marks.flowStarts.map((start) => (
        <PrototypeFlowFlag
          key={start.frameId}
          name={start.name}
          rect={toRect(start.box)}
          onSelect={() => {
            // As its name label: a locked screen is not picked on the canvas.
            if (!isLockedOnCanvas(graph, start.frameId))
              select(nodeSceneTarget(start.frameId));
          }}
          onPlay={() => {
            // Play starts the flow the selection is on: put it on this one.
            select(nodeSceneTarget(start.frameId));
            play();
          }}
        />
      ))}
      {sources.ids.map((sourceId) => (
        <ConnectHandle
          key={sourceId}
          graph={graph}
          surface={canvas}
          sourceId={sourceId}
          onDrop={(drop) => onDrop(sourceId, drop)}
          onDragChange={(dragging) =>
            sources.setDragging(dragging ? sourceId : null)
          }
          onPointerInside={(inside) =>
            sources.setOnHandle(inside ? sourceId : null)
          }
        />
      ))}
      {many && (
        <div
          role='status'
          className='absolute bottom-3 left-1/2 -translate-x-1/2 rounded-md px-2 py-1 text-caption font-medium'
          style={{
            background: 'var(--prototype)',
            color: 'var(--prototype-foreground)',
          }}
        >
          Many connections — showing the selection&apos;s only
        </div>
      )}
      {dropMenu && (
        <ConnectDropMenu
          x={dropMenu.x}
          y={dropMenu.y}
          onCancel={() => setDropMenu(null)}
          onChoose={(localAction) => {
            const { sourceId } = dropMenu;
            setDropMenu(null);
            void connect({ sourceId, localAction }).then(
              (created) =>
                created &&
                focusNoodle({
                  nodeId: sourceId,
                  interactionId: created.interactionId,
                }),
            );
          }}
        />
      )}
    </div>
  );
}

/**
 * The layers that show a connect handle: the single selected layer, the layer
 * under the pointer, and the one a connection is being dragged from. The
 * canvas forgets its hover the moment the pointer moves onto the handle (it
 * sits above the canvas), so the hovered layer's handle is KEPT while the
 * pointer stays on that layer or its handle, and let go once it strays.
 */
function useConnectSources(
  graph: SceneGraph,
  canvas: CanvasSurface,
  selectedIds: ReadonlySet<string>,
) {
  const hoveredId = useHoveredId();
  const [kept, setKept] = useState<string | null>(null);
  const [onHandle, setOnHandle] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const connectable = (id: string | null): id is string => {
    const node = id === null ? undefined : graph.getNode(id);
    return node !== undefined && canEditPrototypeOnCanvas(graph, node);
  };
  const candidate = connectable(hoveredId) ? hoveredId : null;
  if (candidate !== null && candidate !== kept) setKept(candidate);

  useWindowEvent(
    'pointermove',
    (event) => {
      if (kept === null || hoveredId === kept || onHandle === kept) return;
      const world = worldBox(graph, kept);
      const box = world ? projectBox(canvas, world) : null;
      const at = canvas.toSurface(
        canvas.clientToWorld(event.clientX, event.clientY),
      );
      if (box && near(box, at)) return;
      setKept(candidate);
    },
    kept !== null,
  );

  const selected = selectedIds.size === 1 ? [...selectedIds][0]! : null;
  const ids = [
    ...new Set(
      [selected, kept, dragging].filter((id): id is string => connectable(id)),
    ),
  ];
  return { ids, setOnHandle, setDragging };
}

/** Inside the layer's box, or close enough to its handle. */
function near(box: Bounds, at: { x: number; y: number }): boolean {
  const handle = connectHandlePoint(box);
  if (
    Math.hypot(at.x - handle.x, at.y - handle.y) <=
    HANDLE_RADIUS + HANDLE_SLACK
  )
    return true;
  return (
    at.x >= box.x &&
    at.x <= box.x + box.width &&
    at.y >= box.y &&
    at.y <= box.y + box.height
  );
}

/** A connection whose screen is gone still leaves its element, ending in empty space beside it. */
function brokenRoute(source: Bounds): ConnectionRoute {
  return routeBetweenPoints(
    connectHandlePoint(source),
    'right',
    {
      x: source.x + source.width + BROKEN_REACH,
      y: source.y + source.height / 2,
    },
    'left',
  );
}

const ORDER: Record<NoodleState, number> = {
  rest: 0,
  emphasized: 1,
  focused: 2,
};

const formatDelay = (ms: number) =>
  ms % 1000 === 0 ? `${ms / 1000} s` : `${Math.round(ms / 100) / 10} s`;

const OVERLAY_POSITION_LABEL = {
  center: 'center',
  top: 'top',
  bottom: 'bottom',
} as const;

/** Every connection to a screen as its own noodle, fanned where several enter one edge. */
function ConnectionNoodles({
  canvas,
  connections,
  stateOf,
  hovered,
  onHover,
  nameOf,
  onFocus,
}: {
  canvas: CanvasSurface;
  connections: readonly PrototypeConnection[];
  stateOf(connection: PrototypeConnection): NoodleState;
  hovered: string | null;
  onHover(key: string | null): void;
  nameOf(id: string | null): string;
  onFocus(target: PrototypeFocus): void;
}) {
  const toScreen = connections.filter((c) => c.targetId !== null);
  const routes = layoutConnectionRoutes(
    toScreen.flatMap((c) =>
      c.targetBox
        ? [
            {
              key: c.key,
              source: projectBox(canvas, c.sourceBox),
              target: projectBox(canvas, c.targetBox),
              targetId: c.targetId!,
            },
          ]
        : [],
    ),
  );
  const drawn = toScreen
    .map((connection) => {
      const source = projectBox(canvas, connection.sourceBox);
      const route = routes.get(connection.key) ?? brokenRoute(source);
      return { connection, source, route, state: stateOf(connection) };
    })
    .filter(({ route }) => !routeOffSurface(route, canvas.width, canvas.height))
    .sort((a, b) => ORDER[a.state] - ORDER[b.state]);

  return (
    <>
      <svg
        className='absolute inset-0 h-full w-full overflow-visible'
        width={canvas.width}
        height={canvas.height}
      >
        {drawn.map(({ connection, route, state }) => {
          const end: NoodleEnd =
            connection.targetBox === null
              ? 'broken'
              : connection.action === 'open-overlay'
                ? 'hollow-arrow'
                : 'arrow';
          return (
            <PrototypeNoodle
              key={connection.key}
              route={route}
              state={state}
              end={end}
              hovered={hovered === connection.key}
              label={`Connection from ${nameOf(connection.sourceId)} to ${nameOf(connection.targetId)}`}
              onFocus={() =>
                onFocus({
                  nodeId: connection.sourceId,
                  interactionId: connection.interactionId,
                })
              }
              onHover={(on) => onHover(on ? connection.key : null)}
            />
          );
        })}
      </svg>
      {drawn.map(({ connection, source, route, state }) => {
        if (Math.min(source.width, source.height) < MIN_LABELLED_SIZE)
          return null;
        const broken = connection.targetBox === null;
        const labelled =
          broken || state !== 'rest' || hovered === connection.key;
        if (!labelled) return null;
        const delay =
          connection.trigger.kind === 'after-delay'
            ? connection.trigger.delayMs
            : null;
        return (
          <div key={connection.key} className='contents'>
            {delay !== null && (
              <NoodleChip at={{ x: route.start.x + 22, y: route.start.y - 12 }}>
                <Clock size={10} aria-hidden />
                {formatDelay(delay)}
              </NoodleChip>
            )}
            {connection.overlayPosition !== null && !broken && (
              <NoodleChip at={route.mid}>
                Overlay · {OVERLAY_POSITION_LABEL[connection.overlayPosition]}
              </NoodleChip>
            )}
            {broken && (
              <NoodleChip at={route.end} danger>
                <AlertTriangle size={10} aria-hidden />
                Missing frame
              </NoodleChip>
            )}
          </div>
        );
      })}
    </>
  );
}

/** Zoomed out: one link per pair of screens, with how many interactions it stands for. */
function MergedLinks({
  canvas,
  connections,
  selectedIds,
  hovered,
  onHover,
  nameOf,
  onFocus,
}: {
  canvas: CanvasSurface;
  connections: readonly PrototypeConnection[];
  selectedIds: ReadonlySet<string>;
  hovered: string | null;
  onHover(key: string | null): void;
  nameOf(id: string | null): string;
  onFocus(target: PrototypeFocus): void;
}) {
  const drawn = mergeScreenConnections(connections)
    .map((link) => {
      const source = projectBox(canvas, link.sourceBox);
      const route = link.targetBox
        ? routeConnection(source, projectBox(canvas, link.targetBox))
        : brokenRoute(source);
      const state: NoodleState =
        selectedIds.has(link.sourceScreenId) || selectedIds.has(link.targetId)
          ? 'emphasized'
          : 'rest';
      return { link, route, state };
    })
    .filter(({ route }) => !routeOffSurface(route, canvas.width, canvas.height))
    .sort((a, b) => ORDER[a.state] - ORDER[b.state]);
  return (
    <>
      <svg
        className='absolute inset-0 h-full w-full overflow-visible'
        width={canvas.width}
        height={canvas.height}
      >
        {drawn.map(({ link, route, state }) => (
          <PrototypeNoodle
            key={link.key}
            route={route}
            state={state}
            end={link.targetBox === null ? 'broken' : 'arrow'}
            hovered={hovered === link.key}
            strokeWidth={3}
            label={`${link.count} ${link.count === 1 ? 'connection' : 'connections'} from ${nameOf(link.sourceScreenId)} to ${nameOf(link.targetId)}`}
            onFocus={() =>
              onFocus({
                nodeId: link.first.sourceId,
                interactionId: link.first.interactionId,
              })
            }
            onHover={(on) => onHover(on ? link.key : null)}
          />
        ))}
      </svg>
      {drawn.map(({ link, route }) =>
        link.count > 1 ? (
          <NoodleChip
            key={link.key}
            at={route.mid}
            danger={link.targetBox === null}
          >
            {link.count}
          </NoodleChip>
        ) : null,
      )}
    </>
  );
}

/** "Back" / "Close overlay" beside the element that does it; a click focuses that interaction. */
function LocalActionLabels({
  connections,
  toRect,
  stateOf,
  onFocus,
}: {
  connections: readonly PrototypeConnection[];
  toRect(box: Bounds): Bounds;
  stateOf(connection: PrototypeConnection): NoodleState;
  onFocus(target: PrototypeFocus): void;
}) {
  const stacked = new Map<string, number>();
  return connections.map((connection) => {
    if (connection.targetId !== null) return null;
    const source = toRect(connection.sourceBox);
    if (Math.min(source.width, source.height) < MIN_LABELLED_SIZE) return null;
    // Several on one element stack downwards rather than on top of each other.
    const row = stacked.get(connection.sourceId) ?? 0;
    stacked.set(connection.sourceId, row + 1);
    const state = stateOf(connection);
    const label =
      LOCAL_ACTION_LABELS[
        connection.action as keyof typeof LOCAL_ACTION_LABELS
      ];
    const delay =
      connection.trigger.kind === 'after-delay'
        ? connection.trigger.delayMs
        : null;
    return (
      <button
        key={connection.key}
        type='button'
        className={cn(
          'pointer-events-auto absolute flex items-center gap-1 rounded-md px-1.5 py-0.5 text-caption font-medium whitespace-nowrap',
          state === 'rest' && 'opacity-40 hover:opacity-100',
          state === 'focused' && 'ring-4 ring-prototype/20',
        )}
        style={{
          left: source.x + source.width + 6,
          top: source.y + source.height / 2 + row * 22,
          transform: 'translateY(-50%)',
          background: 'var(--prototype)',
          color: 'var(--prototype-foreground)',
        }}
        onClick={() =>
          onFocus({
            nodeId: connection.sourceId,
            interactionId: connection.interactionId,
          })
        }
      >
        {label}
        {delay !== null && (
          <>
            <Clock size={10} aria-hidden />
            {formatDelay(delay)}
          </>
        )}
      </button>
    );
  });
}
