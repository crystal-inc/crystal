import { useRef, useState } from 'react';
import { ChatAdd, ColorsIcon } from '@repo/ui-kit/icons';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import { useSceneRootIds } from '@/features/editor/core/hooks';
import { Layers } from '@/features/editor/ui/layers';
import { TaskNameInput } from '@/features/editor/ui/tasks/TaskNameInput';
import {
  AppShell,
  CONTROL_HEIGHT,
  CONTROL_ROW_INSET,
  PROPERTIES_PANEL_DEFAULT_WIDTH,
  RIGHT_PANEL_MODULE_RADIUS,
  WORK_SURFACE_GUTTER,
} from '@/shared/app-shell';
import { RenameDuplicateDeleteMenu } from '@/shared/components/RenameDuplicateDeleteMenu';
import { useCanvasTokensStore } from '@/features/editor/core/stores/canvasTokens';
import { CanvasTokensModule } from '@/features/tokens/canvas/components/CanvasTokensModule';
import { useWorkSpace } from './WorkSpaceContext';
import { SidebarModuleRegion } from './sidebar-modules/SidebarModuleRegion';
import { useSidebarModuleHeight } from './sidebar-modules/useSidebarModuleHeight';

/**
 * How the canvas column divides itself.
 *
 * Layers is the subject — it IS the document — so it takes what it needs before
 * anything else is considered. Tasks and Tokens sit beneath it in that order of
 * claim: each grows to its content, stops at a ceiling, and scrolls past it.
 *
 * Nothing here is calculated against anything else. Every module sizes to what
 * it holds. When the column runs out, the ceilinged modules give way FIRST —
 * down to a floor that keeps them usable — and only then does Layers shrink and
 * scroll. So a document with two layers shows a card two layers tall, and one
 * with two hundred shows everything the column can spare.
 *
 * ## And how the reader divides it instead
 *
 * All of the above holds until the reader drags a rule, and then it stops
 * holding FOR THAT MODULE and goes on holding for the others. A dragged module
 * is pinned to the height it was dragged to; its neighbours keep sizing
 * themselves around it.
 *
 * That is a deliberate trade rather than a compromise between the two. A rule
 * that also kept the automatic behaviour would have to decide what a ceiling
 * means for a card the reader has already put at a height of their own, and
 * every answer to that is a card that moves when nobody moved it.
 *
 * There are three rules, and each names the module ABOVE it, because that is
 * the one it resizes: between Tasks and Layers, between Layers and Tokens, and
 * on the bottom edge of Tokens — which has no card under it to divide from, so
 * its rule rides its own edge instead of floating in the space below.
 *
 * A rule moves the edge it sits on and NOTHING ABOVE IT. The two rules between
 * cards get that for free: whatever grows takes it from what is below, and
 * everything above keeps its place. The last rule does not, because there is
 * nothing below it to take from — a full column would find the height by
 * shrinking Layers, and Layers' bottom edge is the Tokens card's TOP, so the
 * reader would drag the bottom edge down and watch the whole card slide up.
 * That is what `pinnedClaim` is for: a pinned module claims from the column
 * exactly what it claimed before it was pinned, and PAINTS the rest past the
 * column's own bottom, over the canvas the column already floats on.
 */

/**
 * Tasks: a heading and about four rows — enough to see what is there and know
 * there is more. It is a list a designer GLANCES at on the way to opening it,
 * so four rows is the whole job.
 */
const TASKS_MAX_HEIGHT = 160;

/**
 * Tokens: twice that, because it is not the same kind of thing.
 *
 * Tasks is a list of titles; Tokens is the palette a designer applies FROM, and
 * it is grouped — a type header, then a group header, then the swatches. Four
 * rows spends three of them on headers and shows a single group's first few
 * swatches, which is a card too short to pick from and tall enough to look like
 * it should be. Two groups is the smallest size at which the list reads as a
 * palette rather than as a cropped one.
 *
 * It stays CEILINGED rather than filling whatever the column has left: the ask
 * was for a bit more room, and a card stretched to the bottom of the viewport
 * over three swatches would be a worse answer than the one it replaced.
 */
const TOKENS_MAX_HEIGHT = 320;

/**
 * And the floor it yields to before Layers gives up anything — the same height
 * Tasks tops out at, because it is the same claim read from the other end: four
 * rows is all Tasks ever needs, and it is the least Tokens can be and still be
 * pickable from.
 *
 * It is a floor on SHRINKING, not on size. A module holding two swatches draws
 * a two-swatch card, not a card two thirds empty — see the split in
 * `CanvasTokensModule` — and one holding nothing gives the space up entirely.
 */
const TOKENS_MIN_HEIGHT = 160;

/**
 * The least any module may be DRAGGED to: its heading, and one row under it.
 *
 * Measured rather than felt — 16 for the card's own padding (`py-2`), 24 for
 * the heading and the foot it keeps (a section label at 1.3, plus `pb-2`), and
 * 28 for one row (`h-7`, what every menu row in this column draws at). Below
 * that a card is a heading with a sliver under it, which says less than the
 * space it costs.
 *
 * It sits UNDER every automatic height on purpose, including the shortest
 * one-row Tasks card. A drag starts from wherever the card already is, so a
 * floor above that would yank the card up on the first pointer move — a
 * correction the reader never asked for, on a gesture that had not yet said
 * anything.
 */
const MODULE_MIN_HEIGHT = 68;

/**
 * How far each module may be dragged.
 *
 * These are a matter of TASTE, and they are no longer what keeps a rule
 * reachable — a constant cannot be, since a module's top edge can sit anywhere
 * in the column and the window it has to stay inside is any height at all. The
 * reachable height is measured at the moment of the drag instead, in
 * `useSidebarModuleHeight`, and applied under whichever of these is smaller. So
 * a ceiling here says how much of a module anyone would want, not how much the
 * window can hold.
 *
 * Three times the Tasks ceiling is about sixteen rows, and twice the Tokens
 * ceiling is four groups where the automatic one shows two. That is as much of
 * either as anyone reads beside a canvas.
 *
 * Layers gets one past any window because it is the module that FILLS the
 * column: its automatic height on a tall display is already several hundred
 * pixels, and a ceiling under that would jump the card the moment it was
 * grabbed. It is also the module that still gives way when the column runs out,
 * pinned or not, so a height past the window is never reached rather than
 * spilling off the bottom.
 */
const TASKS_PINNED_MAX_HEIGHT = TASKS_MAX_HEIGHT * 3;
const TOKENS_PINNED_MAX_HEIGHT = TOKENS_MAX_HEIGHT * 2;
const LAYERS_PINNED_MAX_HEIGHT = 2400;

/**
 * What each drag starts from before its region has reported its own height —
 * the first frame only, and every frame under jsdom, which has no layout to
 * report. The two ceilinged modules seed with their ceiling; Layers has none,
 * so it borrows the taller of the two.
 */
const LAYERS_SEED_HEIGHT = TOKENS_MAX_HEIGHT;

const ACTION_CONTROL_CLASS =
  'flex shrink-0 items-center justify-center rounded-xl bg-app-surface text-foreground-secondary [box-shadow:var(--app-surface-shadow)] transition-[color,background-color,transform] hover:text-foreground active:scale-95 motion-reduce:active:scale-100 focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:ring-offset-2';

/**
 * Default left-panel view: workspace actions, the task list, and the layer
 * tree. Tasks belong to the shared workspace model, so this remains in step
 * with the primary workspace panel.
 *
 * Every row here speaks the `content` menu emphasis rather than the shell's
 * `chrome` one, so the actions and tasks match the layer rows they sit above
 * instead of introducing a second type scale and a second grey in one column.
 */
export function SidebarHomeView() {
  const workSpace = useWorkSpace();
  const rootLayerIds = useSceneRootIds();
  const layersScrollContainerRef = useRef<HTMLDivElement>(null);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const hasLayers = rootLayerIds.length > 0;
  const canvasTokensRequested = useCanvasTokensStore(
    (state) => state.requested,
  );
  const dismissCanvasTokens = useCanvasTokensStore((state) => state.dismiss);
  // Asked for, and the panel not already doing the job. The ask comes first:
  // the module stands IN FOR the Tokens panel, and standing in for something
  // nobody wanted is just clutter on the canvas.
  const canvasTokensShown =
    canvasTokensRequested &&
    !(workSpace.open && workSpace.view.kind === 'tokens');

  /**
   * Which module the column ENDS on.
   *
   * The bottom rule belongs to whichever module is last, not to Tokens — Tokens
   * is just usually the one. With Tokens dismissed the column ends on Layers,
   * and a reader who could drag the bottom edge a moment ago finds nothing to
   * grab; with no layers either it ends on Tasks. A rule between two cards
   * divides them, and the last card's rule rides its own edge because there is
   * nothing under it to divide from — that is a fact about POSITION, so it is
   * derived here rather than written into one module.
   */
  const lastModule: 'tokens' | 'layers' | 'tasks' | null = canvasTokensShown
    ? 'tokens'
    : hasLayers
      ? 'layers'
      : workSpace.tasks.length > 0
        ? 'tasks'
        : null;

  /** The rule a module carries, given whether it is the one at the bottom. */
  const ruleFor = (
    module: 'tokens' | 'layers' | 'tasks',
    label: string,
  ): { placement: 'gap' | 'edge'; label: string } => ({
    placement: lastModule === module ? 'edge' : 'gap',
    label,
  });
  const hasTasks = workSpace.tasks.length > 0;

  // Every module's height, whether or not the module is on screen: a hook
  // cannot be called conditionally, and a height the reader pinned has to
  // survive the module going away and coming back.
  const tasksHeight = useSidebarModuleHeight({
    module: 'tasks',
    seedHeight: TASKS_MAX_HEIGHT,
    minHeight: MODULE_MIN_HEIGHT,
    maxHeight: TASKS_PINNED_MAX_HEIGHT,
  });
  const layersHeight = useSidebarModuleHeight({
    module: 'layers',
    seedHeight: LAYERS_SEED_HEIGHT,
    minHeight: MODULE_MIN_HEIGHT,
    maxHeight: LAYERS_PINNED_MAX_HEIGHT,
  });
  const tokensHeight = useSidebarModuleHeight({
    module: 'tokens',
    seedHeight: TOKENS_MAX_HEIGHT,
    minHeight: MODULE_MIN_HEIGHT,
    maxHeight: TOKENS_PINNED_MAX_HEIGHT,
  });

  return (
    <Layers.Provider scrollContainerRef={layersScrollContainerRef}>
      <div
        className='pointer-events-none absolute bottom-20 z-40 flex flex-col'
        style={{
          left: WORK_SURFACE_GUTTER,
          top: CONTROL_ROW_INSET,
          gap: CONTROL_ROW_INSET,
          width: PROPERTIES_PANEL_DEFAULT_WIDTH,
        }}
      >
        <div
          role='group'
          aria-label='Workspace actions'
          className='pointer-events-auto flex shrink-0 items-center gap-2'
        >
          <button
            type='button'
            aria-label='Tokens'
            aria-pressed={workSpace.open && workSpace.view.kind === 'tokens'}
            className={ACTION_CONTROL_CLASS}
            style={{ width: CONTROL_HEIGHT, height: CONTROL_HEIGHT }}
            onClick={workSpace.showTokens}
          >
            <ColorsIcon aria-hidden='true' size={16} strokeWidth={1.5} />
          </button>

          <button
            type='button'
            className={`${ACTION_CONTROL_CLASS} gap-2 px-2.5 text-section-label font-medium`}
            style={{ height: CONTROL_HEIGHT }}
            onClick={workSpace.createTask}
          >
            <ChatAdd aria-hidden='true' size={16} strokeWidth={1.5} />
            <span className='truncate text-foreground-subtle font-medium'>
              New task
            </span>
          </button>
        </div>

        {hasTasks ? (
          // Never shrinks, so the column's give-way order is unchanged; the
          // rule under it divides Tasks from whatever comes next — or rides
          // its own edge on the rare column where Tasks is all there is.
          <SidebarModuleRegion
            module={tasksHeight}
            handle={ruleFor('tasks', 'Resize Tasks')}
            shrink={0}
          >
            <FloatingContainer
              as='section'
              aria-label='Tasks'
              radius={RIGHT_PANEL_MODULE_RADIUS}
              className='pointer-events-auto flex min-h-0 shrink-0 flex-col px-1 py-2'
              // A ceiling until the reader sets a height, and then just the
              // height: a ceiling left in place would win over a taller one they
              // dragged to, and the card would refuse to follow the rule.
              style={
                tasksHeight.height === null
                  ? { maxHeight: TASKS_MAX_HEIGHT }
                  : { height: tasksHeight.height }
              }
            >
              <div
                role='heading'
                aria-level={2}
                className='px-2 pb-2 text-section-label font-normal leading-[1.3] text-app-label-muted'
              >
                Tasks
              </div>

              {/* Scrolled rather than truncated: "Show more" made the reader ask
                for a list they had already asked for, and the module has a cap
                now, so there is a place for the overflow to go. */}
              <ScrollArea className='min-h-0 flex-1'>
                <div className='flex flex-col gap-0.5 px-1 pb-1'>
                  {/* The menu stays mounted and only its CHILD swaps for the
                  rename input. Unmounting the menu instead makes its
                  focus-return land on whatever is left, which blurs the
                  freshly-focused input and drops straight back out of edit
                  mode. */}
                  {workSpace.tasks.map((task) => (
                    <RenameDuplicateDeleteMenu
                      key={task.id}
                      onRename={() => setEditingTaskId(task.id)}
                      onDuplicate={() => workSpace.duplicateTask(task.id)}
                      onDelete={() => {
                        workSpace.removeTask(task.id);
                        setEditingTaskId((current) =>
                          current === task.id ? null : current,
                        );
                      }}
                    >
                      {task.id === editingTaskId ? (
                        <TaskNameInput
                          title={task.title}
                          onRename={(title) =>
                            workSpace.renameTask(task.id, title)
                          }
                          onFinish={() => setEditingTaskId(null)}
                        />
                      ) : (
                        <AppShell.Menu.Button
                          emphasis='content'
                          pressed={
                            workSpace.open &&
                            workSpace.view.kind === 'chat' &&
                            workSpace.view.taskId === task.id
                          }
                          onClick={() => workSpace.selectTask(task.id)}
                          onDoubleClick={() => setEditingTaskId(task.id)}
                        >
                          <span className='truncate'>{task.title}</span>
                        </AppShell.Menu.Button>
                      )}
                    </RenameDuplicateDeleteMenu>
                  ))}
                </div>
              </ScrollArea>
            </FloatingContainer>
          </SidebarModuleRegion>
        ) : null}

        {hasLayers ? (
          // The one module the column may squeeze past its own content, and
          // the last to be asked for height it is not using.
          <SidebarModuleRegion
            module={layersHeight}
            handle={ruleFor('layers', 'Resize Layers')}
            shrink={1}
            shrinkPastContent
          >
            <FloatingContainer
              as='section'
              aria-labelledby='sidebar-layers-heading'
              radius={RIGHT_PANEL_MODULE_RADIUS}
              // Sized by its content, and the only module that may shrink — so it
              // fills what the capped ones leave when the tree is long, and takes
              // only what the tree needs when it is short. Until the reader says
              // otherwise, and then it is exactly as tall as they said.
              //
              // `shrink-0` once pinned, for the reason the Tokens box refuses:
              // the region above it may be squeezed to nothing, and a card that
              // shrank with it would give back the height the reader had just
              // dragged. Refusing makes the card overflow its region and PAINT
              // past the column's bottom instead — which is what "drag the
              // bottom edge down" has to mean for the module at the bottom.
              className={`pointer-events-auto flex min-h-0 flex-col px-1 py-2${
                layersHeight.height === null ? '' : ' shrink-0'
              }`}
              style={{ height: layersHeight.height ?? undefined }}
            >
              <div
                id='sidebar-layers-heading'
                role='heading'
                aria-level={2}
                className='px-2 pb-2 text-section-label font-normal leading-[1.3] text-app-label-muted'
              >
                Layers
              </div>

              <ScrollArea
                ref={layersScrollContainerRef}
                className='min-h-0 flex-1'
              >
                <div className='pb-2'>
                  <Layers.Tree />
                </div>
              </ScrollArea>
            </FloatingContainer>
          </SidebarModuleRegion>
        ) : null}

        {canvasTokensShown ? (
          // Last in the column, so its rule rides its own bottom edge — and the
          // only module whose pinned height is PAINTED without being CLAIMED.
          //
          // Unpinned, the box keeps flexbox's automatic minimum — no
          // `min-height: 0` — which is what carries the module's own floor out
          // to the column. Pinned, that relay would carry the PINNED height out
          // instead, and a full column would find it by shrinking Layers, whose
          // bottom edge is this module's top: the reader drags the bottom edge
          // down and the whole card slides up. Claiming the same floor either
          // way is what holds the top edge still.
          <SidebarModuleRegion
            module={tokensHeight}
            handle={ruleFor('tokens', 'Resize Tokens')}
            shrink={100}
            pinnedClaim={TOKENS_MIN_HEIGHT}
          >
            {/* The module owns its own box, so its height is set through the
             *  bounds it already takes: a pinned height is both, which is the
             *  same thing as a fixed height said in the module's vocabulary.
             *
             *  What the box holds is still the module's own business, and it
             *  keeps two answers rather than one: left to itself it draws a
             *  card the size of its content, so a short list is not padded out
             *  to a floor; told the height was CHOSEN, it fills it, because a
             *  card stopping short of the rule the reader just dragged reads
             *  as the drag not taking. `pinned` is which of the two. */}
            <CanvasTokensModule
              maxHeight={tokensHeight.height ?? TOKENS_MAX_HEIGHT}
              minHeight={tokensHeight.height ?? TOKENS_MIN_HEIGHT}
              pinned={tokensHeight.height !== null}
              // The same act as the workspace-actions Tokens button above, and
              // deliberately the same call: the module standing in for the
              // panel must not have a second way of opening it.
              onOpenPanel={workSpace.showTokens}
              onDismiss={dismissCanvasTokens}
            />
          </SidebarModuleRegion>
        ) : null}
      </div>
    </Layers.Provider>
  );
}
