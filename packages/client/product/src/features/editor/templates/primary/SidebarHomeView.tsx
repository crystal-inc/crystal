import { useProductCapability } from '@/features/product-access/useProductAccess';
import { ReactProfilerBoundary } from '../../devtools/ReactProfilerBoundary';
import { useCallback, useState, type ReactNode } from 'react';
import {
  ChatAdd,
  ChevronDown,
  Comment,
  SelectPoint3d,
} from '@repo/ui-kit/icons';
import { TaskAgentWorkIndicator } from '@/features/agent/ui/TaskAgentWorkIndicator';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import {
  useCanvasTokensActions,
  useCanvasTokensRequested,
  useSceneRootIds,
} from '@/features/editor/core/hooks';
import {
  EDITOR_STORAGE_KEYS,
  editorPanelPersistence,
} from '@/features/editor/core/storage/editorStorage';
import { SharedLayers, SharedLayersTitle } from './SharedLayers';
import { MainTokensUnavailable } from './MainTokensUnavailable';
import { useMainTokensEligibility } from '../../core/hooks/useMainTokensEligibility';
import { useSharedLayers } from '../../core/hooks/useSharedLayers';
import { Layers } from '@/features/editor/ui/layers';
import { AiNotices } from '@/features/editor/ui/ai';
import {
  AppShell,
  CONTROL_HEIGHT,
  CONTROL_ROW_INSET,
  CANVAS_SIDEBAR_DEFAULT_WIDTH,
  PROPERTIES_PANEL_DEFAULT_WIDTH,
  RIGHT_PANEL_MODULE_RADIUS,
  WORK_SURFACE_GUTTER,
  useAppShellLeftPanelController,
} from '@/shared/app-shell';
import { CanvasTokensModule } from '@/features/tokens/canvas/components/CanvasTokensModule';
import { useActiveSetApplicableTokens } from '@/features/tokens/shared/hooks';
import { useWorkSpace } from './WorkSpaceContext';
import { SidebarModuleRegion } from './sidebar-modules/SidebarModuleRegion';
import {
  useSidebarModuleHeight,
  type SidebarModule,
} from './sidebar-modules/useSidebarModuleHeight';

/**
 * How the canvas column divides itself.
 *
 * Layers is the subject — it IS the document — so it takes what it needs before
 * anything else is considered. Tasks and Tokens sit beneath it in that order of
 * claim: each grows to its content, stops at a ceiling, and scrolls past it.
 *
 * Automatically, no module is calculated against another: every one sizes to
 * what it holds. When the column runs out, the ceilinged modules give way FIRST
 * — down to a floor that keeps them usable — and only then does Layers shrink
 * and scroll. So a document with two layers shows a card two layers tall, and
 * one with two hundred shows everything the column can spare.
 *
 * ## And how the reader divides it instead
 *
 * All of the above holds until the reader drags a rule. A rule BETWEEN cards
 * is a shared divider: one side gains exactly what the other gives, their outer
 * footprint stays put, and both resulting heights are pinned and remembered.
 * The last rule is different because it is an outside edge; it pins only the
 * last module.
 *
 * That is a deliberate trade rather than a compromise between the two. A rule
 * that also kept the automatic behaviour would have to decide what a ceiling
 * means for a card the reader has already put at a height of their own, and
 * every answer to that is a card that moves when nobody moved it.
 *
 * There are three rules, and each names the module whose bottom edge it moves:
 * between Tasks and Layers, between Layers and Tokens, and on the bottom edge
 * of Tokens — which has no card under it to divide from, so its rule rides its
 * own edge instead of floating in the space below.
 *
 * A rule moves the edge it sits on and NOTHING ABOVE IT. Between two cards the
 * inverse deltas make that literal: the lower card changes height rather than
 * translating, so its bottom edge and every module below remain fixed. The
 * last rule has nothing below it to take from — a full column would find the
 * height by shrinking Layers, and Layers' bottom edge is the Tokens card's
 * TOP, so the reader would drag the bottom edge down and watch the whole card
 * slide up.
 * That is what `pinnedClaim` is for: a pinned module claims from the column
 * exactly what it claimed before it was pinned, and PAINTS the rest past the
 * column's own bottom, over the canvas the column already floats on.
 *
 * ## What a DRAG is calculated against
 *
 * A shared divider keeps its pair's total height. Its range is therefore only
 * that total less each side's hard floor: no viewport ceiling is needed,
 * because the pair's outer edges do not move. Both ranges are frozen for the
 * gesture so observer reports cannot make the split chase its own layout.
 *
 * The outside edge DOES change the column's footprint. Painting past the
 * region is why that drag needs the measured bound below. Modules still never
 * measure each other; the edge is held to what everything under it DECLARES:
 *
 *     max = the column's own bottom          (`COLUMN_BOTTOM_INSET`, not the
 *                                             window's — the column stops short
 *                                             to clear the toolbar)
 *         − the dragged module's top edge     the one measurement
 *         − Σ (claim + gap) below it          declared numbers, `reservedBelow`
 *         − the rule's own thickness          so all of it stays grabbable
 *
 * And that is the WHOLE bound — there is no ceiling of taste over it. A ceiling
 * says how much of a module anyone would want to SEE; a reader dragging a rule
 * is saying otherwise, in the one gesture the column offers for saying it, and
 * a control that stops short of the space beside it cannot explain why. The
 * ceilings that used to sit here stopped a Tasks drag dead at 480 on a 1400px
 * window with 668px of column left visibly empty under it. `TASKS_MAX_HEIGHT`
 * and `TOKENS_MAX_HEIGHT` are still ceilings, and still taste — they govern the
 * height nobody chose, which is the only height taste is entitled to.
 *
 * ## What a module CLAIMS, which is not always its floor
 *
 * A module's claim is its floor — until the reader pins it SHORTER than that,
 * and then it is what they pinned it to. The floor is this column's automatic
 * opinion about how small a card may usefully be; a reader who has dragged it
 * below that has already overruled the opinion, and going on booking the floor
 * reserves room nobody is using when the column validates its outer edges.
 *
 * Pinning a module TALLER leaves the claim at the floor, which is not a
 * symmetry failure but the same sentence: a claim is what the column must find
 * for a module, and the extra height of a pinned bottom module is PAINTED past
 * the column rather than found (see `pinnedClaim`). Hence the lesser of the two.
 *
 * It stays a DECLARATION. The claim is the floor and the pinned height, both of
 * which the column already holds; no module measures another, and nothing is
 * learned from the layout. Nor could measuring add anything: a module sizing
 * itself carries its own floor as a `min-height`, so its box is never shorter
 * than the floor already booked for it — the one case where a module claims
 * less than its floor is the one case the column is told about.
 *
 * The bound is computed ONCE, at pointerdown, and frozen for the gesture — see
 * `useSidebarModuleHeight`. A bound re-derived per pointer move is measured
 * against the layout the same gesture is producing, and one that chases its own
 * drag walks the card down to its floor with the reader still holding it.
 *
 * Frozen for its own gesture, and RE-CHECKED whenever the layout moves under
 * it. A pinned height refuses to shrink, so it stands over space the column no
 * longer has the moment something above it grows — a chat arriving in Tasks,
 * the rule above being dragged, Tokens appearing. Each module watches its OWN
 * box and tells the COLUMN when it changes; the column broadcasts that fact so
 * every module re-checks its own top edge. The broadcast matters where there is
 * spare room: a sibling can move a module down without resizing its box, so the
 * moved module has no observer event of its own to wait for. Nothing measures a
 * sibling; each observer still reads only the box it owns. The trigger, and the
 * argument that a correction settles, are in `useSidebarModuleHeight`.
 *
 * A module with nothing to scale offers no rule at all, and is not the one at
 * the bottom for the purpose of drawing one. An empty Tokens card is a single
 * sentence; there is nothing in it to be taller or shorter, so there is nothing
 * for a rule to say. `ruleFor` is where both halves of that are decided.
 */

/**
 * The card's sections speak the inspector's section language — the medium
 * secondary label, hairlines between sections — so the two cards either side
 * of the canvas read as one system. The header hugs its label (a 16px line,
 * 4px above, 6px to the first row) rather than taking the inspector's 36px
 * row: the card closes 4px under its last row, and a 36px header left the top
 * of the card visibly emptier than its bottom. The header's 12px plus the card's 4px puts
 * its text on the 16px column the rows' content starts on, as the inspector's
 * headers share their fields' column.
 */
const SECTION_HEADING_CLASS =
  'flex shrink-0 items-center px-3 pt-1 pb-1.5 text-section-label leading-4 font-medium text-foreground-secondary';
const SECTION_SEPARATOR_STYLE = {
  borderTop: '0.5px solid var(--panel-separator)',
} as const;

/**
 * A section's header in the card, the inspector's (`@repo/ui-kit` `Section`):
 * the label, then a chevron that folds the section to this row.
 */
function CardSectionHeading({
  id,
  open,
  onToggle,
  children,
}: {
  id: string;
  open: boolean;
  onToggle(): void;
  children: ReactNode;
}) {
  return (
    <div
      id={id}
      role='heading'
      aria-level={2}
      className={SECTION_HEADING_CLASS}
    >
      <button
        type='button'
        aria-expanded={open}
        onClick={onToggle}
        className='flex min-w-0 cursor-pointer items-center gap-1'
      >
        <span className='truncate'>{children}</span>
        <ChevronDown
          aria-hidden='true'
          size={10}
          className={`shrink-0 text-app-label-muted transition-transform duration-150 ease-[var(--motion-ease-out)] motion-reduce:transition-none ${open ? '' : '-rotate-90'}`}
        />
      </button>
    </div>
  );
}

/** Four task rows (a `h-7` menu row each, `gap-0.5` between) before scrolling. */
const TASK_ROWS_MAX_HEIGHT = 4 * 28 + 3 * 2;

/**
 * Tokens: three GROUPS, because it is not the same kind of thing.
 *
 * Tasks is a list of titles; Tokens is the palette a designer applies FROM, and
 * it is grouped — a type header, then a group header, then the swatches, which
 * wrap. So the unit here is a group rather than a row, and a group is its
 * header plus TWO rows of swatches: one row is a wrapped line, and two is the
 * least that reads as a set to pick from.
 *
 * Measured the way `MODULE_MIN_HEIGHT` is, from the parts the card draws:
 *
 *     16   the card's own padding (`py-2`)
 *     24   the heading and the foot it keeps (a section label at 1.3, `pb-2`)
 *      8   the list's own foot (`pb-2` inside the scroll)
 *     28   the type header standing over the first group (`h-7`)
 *   3 × 85 a group: its header (`h-7`, 28) and two rows of swatches (a chip is
 *          24.5 in a band that pads it by 2 either side, so 28.5 a row — 57)
 *
 * One group by those parts is 161, i.e. `TOKENS_MIN_HEIGHT` to the pixel, which
 * is what makes that floor "the least Tokens can be and still be pickable
 * from": exactly one group. This is three of them.
 *
 * The number it replaces was 320 — `TASKS_MAX_HEIGHT` doubled, with a comment
 * claiming two groups. Two groups is 246, so 320 was two groups plus a third
 * one's header and most of one row of its swatches: the cropped card that
 * comment said it was avoiding. Three shown whole is 331.
 *
 * It stays CEILINGED rather than filling whatever the column has left: a card
 * stretched to the bottom of the viewport over three swatches would be a worse
 * answer than the one it replaced. What the reader may do about that is drag
 * the rule, which no ceiling here bounds.
 */
const TOKENS_MAX_HEIGHT = 331;

/**
 * And the floor it yields to before Layers gives up anything — the same height
 * Tasks tops out at, because it is the same claim read from the other end: four
 * rows is all Tasks ever needs, and it is the least Tokens can be and still be
 * pickable from.
 *
 * Read in the ceiling's own units, those four rows are exactly ONE group — the
 * type header, the group's header, and two rows of swatches, over the same card
 * chrome (161 to the pixel; see `TOKENS_MAX_HEIGHT`). The two constants meeting
 * at the same number from opposite directions is why this one is not simply a
 * third of that one.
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
 * How far each module may be dragged is NOT a constant, and there is
 * deliberately none here to find.
 *
 * There were three, one per module, described as "a matter of TASTE" applied
 * under the reachable height — and taste is the one thing a drag must not be
 * held to, because dragging the rule IS the reader saying their taste differs.
 * Measured on a 1400px window, the Tasks ceiling of 480 stopped that rule with
 * 668px of column empty below it. The card would not move, the space was right
 * there, and nothing on screen could say which of the two was wrong.
 *
 * Layers' was already an admission of the same thing: 2400, a number chosen to
 * sit past any window precisely so it would never bind, i.e. a ceiling written
 * to have no effect. What actually bounds every module is the room measured at
 * the moment of the drag — `useSidebarModuleHeight`'s `dragRange` — and that is
 * now the only bound there is.
 *
 * Taste keeps the height nobody chose: `TASKS_MAX_HEIGHT` and
 * `TOKENS_MAX_HEIGHT` above.
 */

/**
 * Where the column itself stops, measured up from the bottom of the window.
 *
 * It is not decoration and it is not a margin: the toolbar floats over the
 * canvas along the bottom edge, and this is the room the column leaves it. The
 * number is therefore the column's OWN bottom, and every bound measured "to the
 * bottom" means to here — a drag taken to the window's bottom instead runs the
 * card the last 80px over the toolbar, which is what it used to do.
 *
 * Stated once and used twice, as the column's `bottom` and as the origin of
 * that bound, so the two cannot be edited apart.
 */
export const COLUMN_BOTTOM_INSET = 80;

/**
 * What each drag starts from before its region has reported its own height —
 * the first frame only, and every frame under jsdom, which has no layout to
 * report. The two ceilinged modules seed with their ceiling; Layers has none,
 * so it borrows the taller of the two.
 */
const LAYERS_SEED_HEIGHT = TOKENS_MAX_HEIGHT;

const ACTION_CONTROL_CLASS =
  'flex shrink-0 items-center justify-center rounded-[12px] bg-app-surface text-foreground-secondary [box-shadow:var(--app-surface-shadow)] transition-[color,background-color,transform] hover:text-foreground active:scale-95 motion-reduce:active:scale-100 focus-visible:ring-2 focus-visible:ring-foreground/30 focus-visible:ring-offset-2';

/**
 * The row heading the canvas column: open the Tokens, start a task.
 *
 * Presentational — the column hands it the work space's state and actions —
 * so the loading surface can draw the same row, inert, before the editor (and
 * the work space it would act on) exists.
 */
export function WorkspaceActions({
  tokensPressed,
  onShowTokens,
  onNewTask,
  canCreateTask,
  tasksAvailable = true,
}: {
  readonly tokensPressed: boolean;
  readonly onShowTokens?: () => void;
  readonly onNewTask?: () => void;
  readonly canCreateTask: boolean;
  readonly tasksAvailable?: boolean;
}) {
  return (
    <div
      role='group'
      aria-label='Workspace actions'
      className='pointer-events-auto flex shrink-0 items-center gap-1.5'
    >
      <button
        type='button'
        aria-label='Tokens'
        aria-pressed={tokensPressed}
        className={ACTION_CONTROL_CLASS}
        style={{ width: CONTROL_HEIGHT, height: CONTROL_HEIGHT }}
        onClick={onShowTokens}
      >
        <SelectPoint3d aria-hidden='true' size={16} strokeWidth={1.5} />
      </button>

      {tasksAvailable ? (
        <button
          type='button'
          className={`${ACTION_CONTROL_CLASS} gap-2 px-2.5 text-section-label font-medium disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100`}
          style={{ height: CONTROL_HEIGHT }}
          onClick={onNewTask}
          disabled={!canCreateTask}
        >
          <ChatAdd aria-hidden='true' size={16} strokeWidth={1.5} />
          <span className='truncate text-foreground-subtle font-medium'>
            New task
          </span>
        </button>
      ) : null}
    </div>
  );
}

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
  return (
    <ReactProfilerBoundary id='sidebar'>
      <SidebarHomeViewContent />
    </ReactProfilerBoundary>
  );
}

function SidebarHomeViewContent() {
  const workSpace = useWorkSpace();
  const document = useWorkspaceDoc();
  const layersWidth = useAppShellLeftPanelController({
    defaultSize: CANVAS_SIDEBAR_DEFAULT_WIDTH,
    persistence: editorPanelPersistence({
      sizeKey: EDITOR_STORAGE_KEYS.sidebarLayersWidth,
    }),
  });
  const tokensWidth = useAppShellLeftPanelController({
    defaultSize: PROPERTIES_PANEL_DEFAULT_WIDTH,
    persistence: editorPanelPersistence({
      sizeKey: EDITOR_STORAGE_KEYS.sidebarTokensWidth,
    }),
  });
  const sharedLayers = useSharedLayers();
  const mainTokens = useMainTokensEligibility();
  const rootLayerIds = useSceneRootIds();
  // A region resizing is the column saying that every module's top edge may
  // have moved. Broadcast the fact rather than making a module wait for its
  // OWN box to resize: an automatic Tasks card can grow into spare room and
  // push Layers down without changing Layers' height, so Layers' observer is
  // not guaranteed to fire even though its drag range changed.
  const [columnLayoutVersion, setColumnLayoutVersion] = useState(0);
  const reportColumnLayout = useCallback(
    () => setColumnLayoutVersion((version) => version + 1),
    [],
  );
  // The canvas the panel lists, Main or the side one, decides: an empty one
  // has no panel, as an empty page has none.
  const hasLayers = sharedLayers.showsSide
    ? sharedLayers.sideHasLayers
    : rootLayerIds.length > 0;
  const canvasTokensRequested = useCanvasTokensRequested();
  const { dismiss: dismissCanvasTokens } = useCanvasTokensActions();
  // Asked for, and the panel not already doing the job. The ask comes first:
  // the module stands IN FOR the Tokens panel, and standing in for something
  // nobody wanted is just clutter on the canvas.
  const canvasTokensShown =
    canvasTokensRequested &&
    !(workSpace.open && workSpace.view.kind === 'tokens');
  const aiAvailable = useProductCapability('crystal-ai');
  const hasTasks = aiAvailable && workSpace.sessions.length > 0;
  // Tasks and Layers share one card: the work on this document, then the
  // document itself. It stands while either has something to list.
  const hasStructure = hasTasks || hasLayers;
  // Each list folds to its header, as the inspector's sections do.
  const [tasksOpen, setTasksOpen] = useState(true);
  const [layersOpen, setLayersOpen] = useState(true);

  // What the Tokens module has to show, asked here as well as inside the module
  // because it is the COLUMN that has to know: a module with nothing in it
  // offers no rule, and what a rule above it must leave for it depends on
  // whether it is a palette or a sentence. One hook, one answer, read twice.
  const canvasTokens = useActiveSetApplicableTokens();
  const canvasTokensHaveContent = canvasTokens.tokens.length > 0;
  // An empty Tokens card holds only a sentence, so it stands on the floor every
  // module does rather than the palette's.
  const tokensFloor = canvasTokensHaveContent
    ? TOKENS_MIN_HEIGHT
    : MODULE_MIN_HEIGHT;

  /**
   * The column as it actually stands, top to bottom.
   *
   * Two facts per module, and they are independent on purpose:
   *
   *   - `floor` is what a rule dragged ABOVE this module has to leave for it.
   *     Declared, never measured — see the drag bound at the top of this file.
   *     An empty Tokens card holds only a sentence, so it reserves the same
   *     floor every module does rather than the palette's; over-reserving stops
   *     a drag a little early, which is the harmless direction.
   *   - `resizable` is whether this module has anything to scale, which is what
   *     decides whether it carries a rule at all.
   */
  const column: ReadonlyArray<{
    readonly module: SidebarModule;
    readonly floor: number;
    readonly resizable: boolean;
  }> = [
    ...(hasStructure
      ? [
          {
            module: 'layers' as const,
            floor: MODULE_MIN_HEIGHT,
            resizable: true,
          },
        ]
      : []),
    ...(canvasTokensShown
      ? [
          {
            module: 'tokens' as const,
            floor: tokensFloor,
            resizable: canvasTokensHaveContent,
          },
        ]
      : []),
  ];

  /**
   * What a module CLAIMS of the column: its floor, or the height the reader
   * pinned it to when that is SMALLER.
   *
   * Both halves are declarations the column already holds — the floor above,
   * and the pinned height, which is this column's own state. Nothing is
   * measured, so the rule that no module reads a sibling stands untouched.
   *
   * `Math.min` rather than the pinned height alone: a module pinned TALLER than
   * its floor paints the excess past the column rather than claiming it (see
   * `pinnedClaim` on the region), so the column must still find only the floor.
   */
  const claimOf = (floor: number, pinnedHeight: number | null): number =>
    pinnedHeight === null ? floor : Math.min(floor, pinnedHeight);

  /**
   * What each module below has been found to claim, filled in as the modules
   * are resolved.
   *
   * A plain local, rebuilt every render — it holds no state of its own, it
   * carries an answer from one hook call to the next few lines. A module whose
   * claim has not been resolved yet falls back to its floor, which is the
   * conservative reading and the one every module had before it was pinned.
   */
  const claims = new Map<SidebarModule, number>();

  /**
   * How much of the window under a module's top edge is already spoken for: the
   * clearance the column keeps at its own bottom, plus the claim and the gap of
   * every module below it.
   *
   * A module that is not on screen reads as if it sat at the very top, which
   * over-reserves — nothing is dragging it, so the number is never used, and a
   * hook is called for it only because a hook cannot be called conditionally.
   */
  const reservedBelow = (module: SidebarModule): number => {
    const index = column.findIndex((entry) => entry.module === module);
    const below = index < 0 ? column : column.slice(index + 1);
    return below.reduce(
      (total, entry) =>
        total + (claims.get(entry.module) ?? entry.floor) + CONTROL_ROW_INSET,
      COLUMN_BOTTOM_INSET,
    );
  };

  /**
   * The rule a module carries, or `null` for one that carries none.
   *
   * WHETHER there is a rule and WHERE it is drawn are two different questions,
   * and folding them together is what used to leave the column without a bottom
   * rule. A module with nothing to scale offers none — an empty Tokens card is
   * one sentence, and a rule on it would be a control over nothing. Where a rule
   * IS offered, its placement is a fact about POSITION: between two cards it
   * divides them, and the last card's rule rides its own edge because there is
   * nothing under it to divide from.
   *
   * So dismissing the Tokens content leaves Layers' rule as the column's
   * bottom-most, drawn in the gap it has always been drawn in, because the
   * empty card is still there below it.
   */
  /**
   * Whether this module ends the column.
   *
   * Asked twice, about two different things, which is why it is stated once:
   * it decides where a rule is DRAWN (its own edge, or the gap above the next
   * card), and it decides whether a pinned card may PAINT past the box the
   * column gave it. Both are the same fact — that there is nothing underneath.
   */
  const endsTheColumn = (module: SidebarModule): boolean =>
    column.length > 0 && column[column.length - 1]!.module === module;

  const ruleFor = (
    module: SidebarModule,
    label: string,
  ): { placement: 'gap' | 'edge'; label: string } | null => {
    const index = column.findIndex((entry) => entry.module === module);
    if (index < 0 || !column[index]!.resizable) return null;
    return { placement: endsTheColumn(module) ? 'edge' : 'gap', label };
  };

  // Every module's height, whether or not the module is on screen: a hook
  // cannot be called conditionally, and a height the reader pinned has to
  // survive the module going away and coming back.
  //
  // Resolved BOTTOM-UP, which is the order the bound is stated in: a module's
  // drag is bounded by what the modules below it claim, and the bottom-most has
  // nothing below it to wait for. Each answer is recorded before the module
  // above it asks, so `reservedBelow` reads settled claims rather than assuming
  // floors. (Hook ORDER is fixed across renders either way, which is all React
  // asks of it.)
  const tokensHeight = useSidebarModuleHeight({
    module: 'tokens',
    seedHeight: TOKENS_MAX_HEIGHT,
    minHeight: MODULE_MIN_HEIGHT,
    reservedBelow: reservedBelow('tokens'),
    resizable: canvasTokensHaveContent,
    columnLayoutVersion,
    reportColumnLayout,
  });
  const tokensClaim = claimOf(tokensFloor, tokensHeight.height);
  claims.set('tokens', tokensClaim);

  const layersHeight = useSidebarModuleHeight({
    module: 'layers',
    seedHeight: LAYERS_SEED_HEIGHT,
    minHeight: MODULE_MIN_HEIGHT,
    reservedBelow: reservedBelow('layers'),
    columnLayoutVersion,
    reportColumnLayout,
  });
  claims.set('layers', claimOf(MODULE_MIN_HEIGHT, layersHeight.height));

  return (
    <Layers.Provider>
      <div
        className='pointer-events-none absolute z-40 flex flex-col'
        data-editor-chrome-enter='left'
        style={{
          left: WORK_SURFACE_GUTTER,
          top: CONTROL_ROW_INSET,
          // The same number the drag bound starts from, said once — the column
          // stops here, so that is where "as far down as it goes" is.
          bottom: COLUMN_BOTTOM_INSET,
          gap: CONTROL_ROW_INSET,
        }}
      >
        <WorkspaceActions
          tokensPressed={workSpace.open && workSpace.view.kind === 'tokens'}
          onShowTokens={workSpace.showTokens}
          onNewTask={() => workSpace.newChat()}
          canCreateTask={workSpace.canCreateChat}
          tasksAvailable={aiAvailable}
        />
        {workSpace.modelCatalogNotice ? (
          <AiNotices
            scope='workspace-actions-notice'
            className='pointer-events-auto w-72 max-w-full shrink-0 rounded-[10px] bg-app-surface py-2 shadow-sm'
            notices={[workSpace.modelCatalogNotice]}
            handlers={{ 'reload-models': workSpace.reloadModels }}
          />
        ) : null}

        {hasStructure ? (
          // The one module the column may squeeze past its own content, and
          // the last to be asked for height it is not using.
          <SidebarModuleRegion
            module={layersHeight}
            width={layersWidth}
            widthHandleLabel='Resize Layers width'
            surfaceRadius={RIGHT_PANEL_MODULE_RADIUS}
            below={canvasTokensShown ? tokensHeight : null}
            handle={ruleFor('layers', 'Resize Layers')}
            shrink={1}
            shrinkPastContent
          >
            <FloatingContainer
              as='section'
              aria-label='Tasks and layers'
              radius={RIGHT_PANEL_MODULE_RADIUS}
              // Sized by its content, and the only module that may shrink — so it
              // fills what the capped ones leave when the tree is long, and takes
              // only what the tree needs when it is short. Until the reader says
              // otherwise, and then it is exactly as tall as they said.
              //
              // A pinned card refuses to shrink ONLY while it ends the column,
              // and that condition is the whole of it. Refusing lets the card
              // overflow the box the column gave it and paint past the column's
              // bottom, over the canvas the column already floats on — which is
              // what "drag the bottom edge down" has to mean for the module at
              // the bottom, and harmless there because nothing is under it.
              //
              // With a card BELOW, the same refusal paints straight over that
              // card: Layers ran on underneath the Tokens module, its rows
              // showing past both of its edges. The earlier comment here said
              // "for the module at the bottom" and then applied the rule to
              // every pinned module, which is how a stated condition goes
              // missing. With something below, the card stays inside its box
              // and the drag range is what keeps the height honest.
              // The inspector's box: 4px to the card's edge.
              className={`pointer-events-auto flex min-h-0 flex-col p-1${
                layersHeight.height !== null && endsTheColumn('layers')
                  ? ' shrink-0'
                  : ''
              }`}
              style={{ height: layersHeight.height ?? undefined }}
            >
              {hasTasks ? (
                // The work on this document, above the document itself: four
                // rows at most — a list glanced at on the way to opening one —
                // then it scrolls inside its own share of the card.
                <section
                  aria-labelledby='sidebar-tasks-heading'
                  // 8px under the last row before the hairline — the same
                  // distance the next header's label sits below it (its 4px
                  // padding plus the 16px line's leading above the glyphs).
                  className={`flex shrink-0 flex-col${tasksOpen ? ' pb-2' : ''}`}
                >
                  <CardSectionHeading
                    id='sidebar-tasks-heading'
                    open={tasksOpen}
                    onToggle={() => setTasksOpen((open) => !open)}
                  >
                    Tasks
                  </CardSectionHeading>
                  {tasksOpen ? (
                    <ScrollArea style={{ maxHeight: TASK_ROWS_MAX_HEIGHT }}>
                      <div className='flex flex-col gap-0.5 px-1'>
                        {workSpace.sessions.map((session) => (
                          <AppShell.Menu.Button
                            key={session.id}
                            emphasis='content'
                            pressed={
                              workSpace.open &&
                              workSpace.view.kind === 'chat' &&
                              workSpace.view.sessionId === session.id
                            }
                            onClick={() => workSpace.selectSession(session.id)}
                          >
                            {/* A leading glyph like a layer row's type icon,
                                so the two lists in the card read alike. */}
                            <span className='flex min-w-0 flex-1 items-center gap-1.5'>
                              <Comment
                                aria-hidden='true'
                                size={12}
                                className='shrink-0 text-foreground-muted'
                              />
                              <span className='truncate'>{session.title}</span>
                            </span>
                            <TaskAgentWorkIndicator
                              document={document}
                              sessionId={session.id}
                              running={session.running}
                            />
                          </AppShell.Menu.Button>
                        ))}
                      </div>
                    </ScrollArea>
                  ) : null}
                </section>
              ) : null}

              {hasLayers ? (
                <section
                  aria-labelledby='sidebar-layers-heading'
                  // Collapsed, the section is its header alone and the card
                  // gives the tree's height back.
                  className={`flex min-h-0 flex-col${layersOpen ? ' flex-1' : ' shrink-0'}`}
                  // A hairline between the card's lists, as the inspector
                  // draws between its sections.
                  style={hasTasks ? SECTION_SEPARATOR_STYLE : undefined}
                >
                  <CardSectionHeading
                    id='sidebar-layers-heading'
                    open={layersOpen}
                    onToggle={() => setLayersOpen((open) => !open)}
                  >
                    <SharedLayersTitle />
                  </CardSectionHeading>

                  {/*
                The tree scrolls itself. It is virtualized, so the element it
                measures has to be the one it owns — a scroller above it would
                make the window depend on a box the tree cannot see, and two
                nested scrollers would fight over the same wheel.
              */}
                  {layersOpen ? (
                    <div className='flex min-h-0 flex-1 flex-col'>
                      <SharedLayers />
                    </div>
                  ) : null}
                </section>
              ) : null}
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
            width={tokensWidth}
            widthHandleLabel='Resize Tokens width'
            surfaceRadius={RIGHT_PANEL_MODULE_RADIUS}
            handle={ruleFor('tokens', 'Resize Tokens')}
            shrink={100}
            // The same number the rule above was bounded by, not a second
            // statement of it: what this module ASKS the column for and what
            // the rule above it must LEAVE are one fact, and two spellings of
            // it would agree until one of them was edited. Pinned shorter than
            // the floor, both fall to the pinned height — the column stops
            // holding room the reader has said they do not want.
            pinnedClaim={tokensClaim}
            // Pinned from the panel on the left, it arrives from there: a short
            // slide and fade, not a pop. Less motion asked for: the fade alone.
            className='transition-[opacity,translate] duration-200 ease-[var(--motion-ease-out)] starting:-translate-x-2 starting:opacity-0 motion-reduce:starting:translate-x-0'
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
            {mainTokens.eligible ? (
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
            ) : (
              <MainTokensUnavailable />
            )}
          </SidebarModuleRegion>
        ) : null}
      </div>
    </Layers.Provider>
  );
}
