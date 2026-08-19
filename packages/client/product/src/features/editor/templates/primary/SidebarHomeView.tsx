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

/** How many tasks the list shows before the "Show more" affordance appears. */
const COLLAPSED_TASK_COUNT = 5;

/**
 * The floor the Tokens module keeps beside the canvas, in pixels: its heading
 * plus roughly three type groups with a row of chips each. Below that it stops
 * being a place to pick from and becomes a scrollbar with a title.
 *
 * It is a floor for Tokens and therefore a CEILING for Layers, which would
 * otherwise grow to `max-h-full` and leave nothing. Stated once, as a number
 * rather than a fraction of the viewport, because what has to fit is rows —
 * and a row is a fixed height whatever the window is doing.
 */
const CANVAS_TOKENS_MIN_HEIGHT = 220;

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
  const [showAllTasks, setShowAllTasks] = useState(false);
  const visibleTasks = showAllTasks
    ? workSpace.tasks
    : workSpace.tasks.slice(0, COLLAPSED_TASK_COUNT);
  const hasLayers = rootLayerIds.length > 0;
  const canvasTokensDismissed = useCanvasTokensStore(
    (state) => state.dismissed,
  );
  const dismissCanvasTokens = useCanvasTokensStore((state) => state.dismiss);
  // The module stands IN FOR the Tokens panel, so it appears exactly while that
  // panel is not there to do the job — and stays away once the reader has said
  // they do not want it.
  const canvasTokensShown =
    !(workSpace.open && workSpace.view.kind === 'tokens') &&
    !canvasTokensDismissed;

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

        {visibleTasks.length > 0 ? (
          <FloatingContainer
            as='section'
            aria-label='Tasks'
            radius={RIGHT_PANEL_MODULE_RADIUS}
            className='pointer-events-auto shrink-0 px-1 py-2'
          >
            <div
              role='heading'
              aria-level={2}
              className='px-2 pb-2 text-section-label font-normal leading-[1.3] text-app-label-muted'
            >
              Tasks
            </div>

            <div className='flex flex-col gap-0.5 px-1'>
              {/* The menu stays mounted and only its CHILD swaps for the
                  rename input. Unmounting the menu instead makes its
                  focus-return land on whatever is left, which blurs the
                  freshly-focused input and drops straight back out of edit
                  mode. */}
              {visibleTasks.map((task) => (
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
                      onRename={(title) => workSpace.renameTask(task.id, title)}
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

              {workSpace.tasks.length > COLLAPSED_TASK_COUNT && (
                <AppShell.Menu.Button
                  emphasis='content'
                  onClick={() => setShowAllTasks((current) => !current)}
                  className='text-foreground-muted'
                >
                  {showAllTasks ? 'Show less' : 'Show more'}
                </AppShell.Menu.Button>
              )}
            </div>
          </FloatingContainer>
        ) : null}

        {hasLayers ? (
          <FloatingContainer
            as='section'
            aria-labelledby='sidebar-layers-heading'
            radius={RIGHT_PANEL_MODULE_RADIUS}
            className='pointer-events-auto flex h-fit min-h-0 flex-col px-1 py-2'
            // Capped so the Tokens module below always has its floor. Without
            // one open, the whole column is still the layers' to take.
            style={{
              maxHeight: canvasTokensShown
                ? `calc(100% - ${CANVAS_TOKENS_MIN_HEIGHT + CONTROL_ROW_INSET}px)`
                : '100%',
            }}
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
            minHeight={CANVAS_TOKENS_MIN_HEIGHT}
            onDismiss={dismissCanvasTokens}
          />
        ) : null}
      </div>
    </Layers.Provider>
  );
}
