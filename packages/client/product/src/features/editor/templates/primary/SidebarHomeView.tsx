import { useAgentPanelAvailable } from '@/features/product-access/useProductAccess';
import { ReactProfilerBoundary } from '../../devtools/ReactProfilerBoundary';
import { useCallback, useState, type ReactNode, type Ref } from 'react';
import { ChatAdd, ChevronDown, SelectPoint3d } from '@repo/ui-kit/icons';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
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
import { TaskHistoryList } from './TaskHistory';
import { SidebarModuleRegion } from './sidebar-modules/SidebarModuleRegion';
import {
  useSidebarModuleHeight,
  type SidebarModule,
} from './sidebar-modules/useSidebarModuleHeight';

/**
 * Layers takes the space its tree needs. The optional pinned Tokens module is
 * capped until resized and yields first when the column runs out of room.
 * The shared divider preserves both modules' combined height. The bottom
 * handle is bounded by the column, which leaves space for the toolbar.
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

/** The automatic palette fits three swatch groups and can yield to one. */
const TOKENS_MAX_HEIGHT = 331;
const TOKENS_MIN_HEIGHT = 160;
/** Room for a module's header and one row. */
const MODULE_MIN_HEIGHT = 68;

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
 * report. Layers has no automatic ceiling, so it uses the Tokens ceiling as its seed.
 */
const LAYERS_SEED_HEIGHT = TOKENS_MAX_HEIGHT;

const ACTION_CONTROL_CLASS =
  'flex shrink-0 items-center justify-center rounded-[12px] bg-app-surface text-foreground-secondary [box-shadow:var(--app-surface-shadow)] transition-[color,background-color,transform] hover:text-foreground active:scale-95 motion-reduce:active:scale-100 focus-visible:ring-2 focus-visible:ring-foreground/30 focus-visible:ring-offset-2';

/**
 * The row heading the canvas column: start a task, open Tokens.
 *
 * Presentational — the column hands it the work space's state and actions —
 * so the loading surface can draw the same row, inert, before the editor (and
 * the work space it would act on) exists.
 */
export function WorkspaceActions({
  tokensPressed,
  showTokens = true,
  tokensTrigger,
  onShowTokens,
  onNewTask,
  canCreateTask,
  tasksAvailable = true,
}: {
  readonly tokensPressed: boolean;
  readonly showTokens?: boolean;
  readonly tokensTrigger?: Ref<HTMLButtonElement>;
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
            New chat
          </span>
        </button>
      ) : null}

      {showTokens ? (
        <button
          ref={tokensTrigger}
          type='button'
          aria-label='Tokens'
          aria-pressed={tokensPressed}
          className={ACTION_CONTROL_CLASS}
          style={{ width: CONTROL_HEIGHT, height: CONTROL_HEIGHT }}
          onClick={onShowTokens}
        >
          <SelectPoint3d aria-hidden='true' size={16} strokeWidth={1.5} />
        </button>
      ) : null}
    </div>
  );
}

export function SidebarHomeView({
  mode = 'page',
  tokensTrigger,
  tokensAvailable,
}: {
  mode?: 'page' | 'space';
  tokensTrigger?: Ref<HTMLButtonElement>;
  tokensAvailable?: boolean;
} = {}) {
  return (
    <ReactProfilerBoundary id='sidebar'>
      <SidebarHomeViewContent
        onPage={mode === 'page'}
        tokensTrigger={tokensTrigger}
        tokensAvailable={tokensAvailable}
      />
    </ReactProfilerBoundary>
  );
}

function SidebarHomeViewContent({
  onPage,
  tokensTrigger,
  tokensAvailable,
}: {
  onPage: boolean;
  tokensTrigger?: Ref<HTMLButtonElement>;
  tokensAvailable?: boolean;
}) {
  const workSpace = useWorkSpace();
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
  // A sibling can move a module without resizing it, changing its drag range.
  const [columnLayoutVersion, setColumnLayoutVersion] = useState(0);
  const reportColumnLayout = useCallback(
    () => setColumnLayoutVersion((version) => version + 1),
    [],
  );
  // The canvas the panel lists, Main or the side one, decides: an empty one
  // has no panel, as an empty page has none.
  const hasLayers = sharedLayers.showsSide
    ? sharedLayers.sideHasLayers
    : onPage && rootLayerIds.length > 0;
  const canvasTokensRequested = useCanvasTokensRequested();
  const { dismiss: dismissCanvasTokens } = useCanvasTokensActions();
  // Asked for, and the panel not already doing the job. The ask comes first:
  // the module stands IN FOR the Tokens panel, and standing in for something
  // nobody wanted is just clutter on the canvas.
  const canvasTokensShown =
    canvasTokensRequested &&
    mainTokens.availableInSpace &&
    !(workSpace.open && workSpace.view.kind === 'tokens');
  const aiAvailable = useAgentPanelAvailable();
  const hasTasks = onPage && aiAvailable && workSpace.sessions.length > 0;
  const hasStructure = hasTasks || hasLayers;
  const [tasksOpen, setTasksOpen] = useState(true);
  const showTokens = onPage || (tokensAvailable ?? mainTokens.availableInSpace);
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
        {showTokens || aiAvailable ? (
          <WorkspaceActions
            showTokens={showTokens}
            tokensPressed={workSpace.open && workSpace.view.kind === 'tokens'}
            tokensTrigger={tokensTrigger}
            onShowTokens={workSpace.showTokens}
            onNewTask={() => workSpace.newChat()}
            canCreateTask={workSpace.canCreateChat}
            tasksAvailable={aiAvailable}
          />
        ) : null}
        {onPage && workSpace.modelCatalogNotice ? (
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
              aria-label={hasTasks ? 'Tasks and layers' : 'Layers'}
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
                <section
                  aria-labelledby='sidebar-tasks-heading'
                  className={`flex shrink-0 flex-col${tasksOpen ? ' pb-2' : ''}`}
                >
                  <CardSectionHeading
                    id='sidebar-tasks-heading'
                    open={tasksOpen}
                    onToggle={() => setTasksOpen((open) => !open)}
                  >
                    Tasks
                  </CardSectionHeading>
                  {tasksOpen ? <TaskHistoryList /> : null}
                </section>
              ) : null}
              {hasTasks && hasLayers ? (
                <div className='my-1 h-px shrink-0 bg-[var(--panel-separator)]' />
              ) : null}
              {hasLayers ? (
                <div
                  className={`flex min-h-0 flex-col${layersOpen ? ' flex-1' : ' shrink-0'}`}
                >
                  <CardSectionHeading
                    id='sidebar-layers-heading'
                    open={layersOpen}
                    onToggle={() => setLayersOpen((open) => !open)}
                  >
                    <SharedLayersTitle />
                  </CardSectionHeading>
                  {/* The virtualized tree owns its scroll container. */}
                  {layersOpen ? (
                    <div className='flex min-h-0 flex-1 flex-col'>
                      <SharedLayers />
                    </div>
                  ) : null}
                </div>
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
