import { useRef, useState } from 'react';
import { AGENT_MAX_SELECTED_IDS } from '@repo/api-contracts';
import { Code, Folder, Plus } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { Button } from '@repo/ui-kit/buttons/Button';
import { notify } from '@repo/ui-kit/feedback/notify';
import { useWorkspaceProjects } from '@/features/editor/core/code-projects/useWorkspaceProjects';
import { useCodeCanvasBuildOwner } from '@/features/editor/core/code-mode/useCodeCanvasBuilds';
import type { CodeCanvasBuildTarget } from '@/features/editor/core/code-mode/codeCanvasBuilds';
import { useCodeCanvasFrames } from '@/features/editor/core/code-mode/useCodeCanvasFrames';
import { isCodeCanvasTarget } from '@/features/editor/core/code-mode/codeCanvasFrame';
import { useActiveTool } from '@/features/editor/core/hooks';
import { Toolbar } from '@/features/editor/ui/toolbar';
import { CommentTool } from '@/features/editor/ui/toolbar/tools';
import { MoveToolMenu } from './MoveToolMenu';
import { useWorkSpace } from './WorkSpaceContext';

interface CanvasSelection {
  readonly pageId: string;
  readonly frameIds: readonly string[];
}

export function CodeCanvasToolbar() {
  const {
    session,
    pageId,
    documentKey,
    frameIds,
    selectedIds,
    onlyInSync,
    isInSync,
  } = useCodeCanvasFrames();
  const owner = useCodeCanvasBuildOwner();
  const projects = useWorkspaceProjects(session.document.id);
  const workspace = useWorkSpace();
  const { activeTool } = useActiveTool();
  const [choosing, setChoosing] = useState<CanvasSelection | null>(null);
  const [starting, setStarting] = useState(false);
  const [picking, setPicking] = useState(false);
  const launchIntent = useRef(0);
  const selectionCount = frameIds.length;
  const mainProject = projects.projects.find(
    ({ connected, legacyConnection }) => connected && !legacyConnection,
  );
  const hasLegacyProject = projects.projects.some(
    ({ legacyConnection }) => legacyConnection,
  );

  const reason = !projects.available
    ? 'Bring to code is available in the desktop app'
    : !workspace.codeModelId
      ? 'No local agent model is available'
      : projects.pending || projects.importing.length > 0
        ? 'Loading projects'
        : projects.error
          ? projects.error
          : selectionCount > AGENT_MAX_SELECTED_IDS
            ? `Select up to ${AGENT_MAX_SELECTED_IDS} items`
            : !pageId || !selectionCount
              ? selectedIds.size
                ? 'The selection is already being brought to code'
                : onlyInSync
                  ? 'The selection is already in sync'
                  : 'Select a frame, component, or variant'
              : undefined;

  function launch(
    selection: CanvasSelection,
    project: CodeCanvasBuildTarget | null,
  ) {
    const modelId = workspace.codeModelId;
    if (!owner || starting || !modelId || projects.pending) return;
    const graph = session.document.getPage(selection.pageId)?.sceneGraph;
    if (
      !graph ||
      selection.frameIds.some(
        (id) => !isCodeCanvasTarget(graph, graph.getNode(id)) || isInSync(id),
      )
    ) {
      setChoosing(null);
      notify('The selection has changed. Select the items again.', {
        severity: 'error',
      });
      return;
    }
    setChoosing(null);
    setStarting(true);
    const intent = ++launchIntent.current;
    const clearStarting = () => {
      if (launchIntent.current === intent) setStarting(false);
    };
    void owner
      .start(
        { ...selection, documentKey, target: project },
        (text, editorContext, onSessionCreated) => {
          if (!session.binding.isCurrent()) return Promise.resolve(null);
          return new Promise((resolve) => {
            workspace.startChat(
              text,
              modelId,
              (sessionId) => {
                clearStarting();
                if (!sessionId) resolve(null);
              },
              { editorContext, onSessionCreated, onTurnStarted: resolve },
            );
          });
        },
      )
      .then((result) => {
        clearStarting();
        if (result === 'busy')
          notify('A build is already using this project or selection.', {
            severity: 'warning',
          });
        if (result === 'failed')
          notify('Could not start Bring to code. Your selection was kept.', {
            severity: 'error',
          });
      });
  }

  function bringSelection() {
    if (reason || starting || !pageId) return;
    const selection = { pageId, frameIds };
    if (mainProject) {
      const { id, directory } = mainProject;
      launch(selection, { projectId: id, directory });
    } else {
      setChoosing(selection);
    }
  }

  async function chooseFolder() {
    setPicking(true);
    try {
      await projects.pickProject();
    } catch {
      notify('Could not connect this folder.', { severity: 'error' });
    } finally {
      setPicking(false);
    }
  }

  async function attachProject(selection: CanvasSelection, projectId: string) {
    setPicking(true);
    try {
      const project = await projects.selectMain(projectId);
      if (project?.connected)
        launch(selection, {
          projectId: project.id,
          directory: project.directory,
        });
    } catch {
      notify('Could not use this folder for the Project.', {
        severity: 'error',
      });
    } finally {
      setPicking(false);
    }
  }

  return (
    <>
      <Toolbar.Provider orientation='horizontal' menuResetKey={activeTool}>
        <div className='relative' role='toolbar' aria-label='Code canvas tools'>
          <p
            aria-live='polite'
            className='pointer-events-none absolute bottom-full left-1/2 mb-2 w-max -translate-x-1/2 rounded-md bg-app-surface px-2 py-1 text-caption text-app-label-muted shadow-[var(--app-surface-shadow)]'
          >
            {reason ?? `${selectionCount} selected`}
          </p>
          <Toolbar.Bar className='gap-1'>
            <MoveToolMenu />
            <CommentTool />
            <Toolbar.Separator />
            <Tooltip label={reason ?? 'Bring to code'}>
              <Button
                variant='primary'
                className='mr-0.5 whitespace-nowrap px-2.5'
                aria-label='Bring to code'
                icon={<Code size={16} aria-hidden='true' />}
                disabled={!!reason || starting || !owner}
                onClick={bringSelection}
              >
                Bring to code
              </Button>
            </Tooltip>
          </Toolbar.Bar>
        </div>
      </Toolbar.Provider>
      {choosing ? (
        <Dialog
          open
          ariaLabel='Choose a project'
          className='w-[min(360px,calc(100vw-32px))] space-y-2 p-4'
          onClose={() => {
            if (!picking) setChoosing(null);
          }}
          closeOnOutsideClick
        >
          <h2 className='text-title font-semibold'>Choose a project</h2>
          <div className='grid gap-1'>
            {mainProject ? (
              <Button
                className='justify-start'
                icon={<Folder size={15} aria-hidden='true' />}
                disabled={picking || projects.pending}
                onClick={() =>
                  launch(choosing, {
                    projectId: mainProject.id,
                    directory: mainProject.directory,
                  })
                }
              >
                <span className='truncate'>{mainProject.name}</span>
              </Button>
            ) : (
              <>
                {projects.projects.map((project) => (
                  <Button
                    key={project.id}
                    className='justify-start'
                    icon={<Folder size={15} aria-hidden='true' />}
                    disabled={
                      picking || projects.pending || project.unavailable
                    }
                    onClick={() => void attachProject(choosing, project.id)}
                  >
                    <span className='truncate'>
                      Use {project.name} for Project
                    </span>
                  </Button>
                ))}
                {!hasLegacyProject ? (
                  <Button
                    variant='primary'
                    icon={<Plus size={15} aria-hidden='true' />}
                    disabled={picking || projects.pending}
                    onClick={() => launch(choosing, null)}
                  >
                    Create project
                  </Button>
                ) : null}
                <Button
                  icon={<Folder size={15} aria-hidden='true' />}
                  disabled={picking || projects.pending}
                  onClick={() => void chooseFolder()}
                >
                  Choose folder
                </Button>
              </>
            )}
          </div>
          <Button
            variant='ghost'
            disabled={picking}
            onClick={() => setChoosing(null)}
          >
            Cancel
          </Button>
        </Dialog>
      ) : null}
    </>
  );
}
