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

        {workSpace.tasks.length > 0 ? (
          <FloatingContainer
            as='section'
            aria-label='Tasks'
            radius={RIGHT_PANEL_MODULE_RADIUS}
            className='pointer-events-auto flex min-h-0 shrink-0 flex-col px-1 py-2'
            style={{ maxHeight: TASKS_MAX_HEIGHT }}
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
        ) : null}

        {hasLayers ? (
          <FloatingContainer
            as='section'
            aria-labelledby='sidebar-layers-heading'
            radius={RIGHT_PANEL_MODULE_RADIUS}
            // Sized by its content, and the only module that may shrink — so it
            // fills what the capped ones leave when the tree is long, and takes
            // only what the tree needs when it is short.
            className='pointer-events-auto flex min-h-0 flex-col px-1 py-2'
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
        ) : null}

        {canvasTokensShown ? (
          <CanvasTokensModule
            maxHeight={TOKENS_MAX_HEIGHT}
            minHeight={TOKENS_MIN_HEIGHT}
            onDismiss={dismissCanvasTokens}
          />
        ) : null}
      </div>
    </Layers.Provider>
  );
}
