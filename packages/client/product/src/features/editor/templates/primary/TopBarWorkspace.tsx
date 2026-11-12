import { requestDocumentPages } from '@/features/editor/core/editor-tabs/tabPalette';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import {
  workspaceReferenceForCatalog,
  useOptionalWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { Fragment, useState } from 'react';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { persistWorkspaceRef } from '@/features/workspace-runtime/storedWorkspaceRef';
import {
  Check,
  ChevronDown,
  Download,
  Pencil,
  PanelRightOpen,
} from '@repo/ui-kit/icons';
import { notify } from '@repo/ui-kit/feedback/notify';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import type { ProjectId, TeamId, WorkspaceDoc } from '@repo/workspace';
import { useCatalogNavigation } from '@/features/workspace-catalog';
import {
  useProjects,
  useWorkspaceCollection,
} from '@/features/workspace-catalog';
import {
  useWorkspaceName,
  useWorkspaceNameAvailability,
} from '@/features/editor/core/hooks';
import { useOptionalWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  exportCrystalWorkspace,
  exportCrystalDocument,
} from '@/features/crystal-file/exportCrystal';
import { useOptionalWorkspaceDocumentService } from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import { getWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import { WorkspaceNameField } from './shell/WorkspaceNameField';
import {
  EDITOR_BACK_BUTTON_LEADING_OFFSET,
  EditorBackButton,
} from '@/features/editor/ui/status/EditorBackButton';
import { WorkspaceNamePlaceholder } from './shell/WorkspaceNamePlaceholder';

/**
 * The name shares the page tabs' quiet metrics but one step up in weight —
 * it names the document, they name its parts. `translate-y-px` is an optical
 * correction, not layout: the active tab hangs one pixel into the canvas and
 * the traffic lights centre on the bar's true middle, so text centred by flex
 * alone reads a pixel high next to both.
 */
const NAME_TRIGGER_CLASS_NAME =
  'flex h-[30px] max-w-[320px] translate-y-px items-center gap-1 rounded-[9px] px-1.5 text-label font-medium text-foreground transition-colors hover:bg-app-control-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30';

const NAME_INPUT_CLASS_NAME =
  'h-[30px] w-[240px] translate-y-px rounded-[9px] bg-app-control-hover px-1.5 text-label font-medium text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30';

/** The zoom menu's row metrics, on the same inverted card. */
const MENU_ROW_CLASS_NAME =
  'flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-section-label font-medium text-app-inverted-foreground transition-colors hover:bg-app-inverted-foreground/10 focus-visible:ring-2 focus-visible:ring-app-inverted-foreground/30';

/** A project's name heading its group of workspaces — a label, not a row. */
const MENU_GROUP_LABEL_CLASS_NAME =
  'select-none px-2.5 pb-1 pt-2 text-caption font-semibold uppercase tracking-wide text-app-inverted-foreground/50';

/**
 * The crumb is context in a tight bar, so a name ending in the word "project"
 * drops it — "Default's project" reads as "Default's / Netflix", the crumb's
 * own position already saying it is a project. Only the SHORT display does
 * this: the menu's group headings and the accessible label keep the full name,
 * and a name that IS just "Project" keeps it too rather than vanishing.
 */
function projectCrumbLabel(name: string): string {
  const shortened = name.replace(/\s+projects?$/i, '');
  return shortened.length > 0 ? shortened : name;
}

/**
 * The bar's leading cluster: the way back to the dashboard — a chevron, the
 * "one level up" glyph, rather than an iconographic destination — then the
 * open workspace's location and name.
 */
export function TopBarWorkspace({
  panelCloseVisible,
}: {
  panelCloseVisible: boolean;
}) {
  const { navigate } = useCatalogNavigation();

  return (
    <div
      className='pointer-events-auto flex h-full min-w-0 shrink-0 items-center gap-1'
      style={{
        marginLeft: panelCloseVisible ? 0 : EDITOR_BACK_BUTTON_LEADING_OFFSET,
      }}
    >
      <EditorBackButton onClick={() => navigate({ screen: 'dashboard' })} />
      {/* The back button was already here on the loading surface; only what
          follows it enters with the rest of the chrome. */}
      <div
        className='flex h-full min-w-0 items-center gap-1'
        data-editor-chrome-enter='top'
      >
        <WorkspaceName />
      </div>
    </div>
  );
}

/**
 * The catalog names the workspace, lists its siblings and performs the rename,
 * and the editor deliberately opens without one (private browsing, storage
 * exhausted). Until it has answered there is nothing true to write here — a
 * wrong name ("Untitled") flashing right before the real one is worse than a
 * placeholder — so the bar holds the same placeholder the loading surface
 * showed. If the catalog never becomes ready there is nothing to offer, and
 * the bar renders nothing rather than a dead control.
 */
function WorkspaceName() {
  const availability = useWorkspaceNameAvailability();
  const doc = useOptionalWorkspaceDoc();
  // No open document — a bar rendered outside the booted editor tree — means
  // there is no workspace to name; degrade to quiet bar, don't throw.
  if (!doc || availability === 'unavailable') return null;
  if (availability === 'loading') return <WorkspaceNamePlaceholder />;
  return <WorkspaceCrumbs doc={doc} />;
}

function WorkspaceCrumbs({ doc }: { doc: WorkspaceDoc }) {
  const documents = useOptionalWorkspaceDocumentService();
  const { navigate } = useCatalogNavigation();
  const context = useOptionalWorkspaceCatalog();
  const docId = doc.id;
  const { name, rename, project, pending } = useWorkspaceName(docId);
  const [open, setOpen] = useState(false);
  const editor = useEditorSpace();
  const [renaming, setRenaming] = useState(false);
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);

  if (pending) return <WorkspaceNamePlaceholder />;
  return (
    <div className='flex min-w-0 items-center'>
      {renaming ? (
        <WorkspaceNameField
          name={name}
          onRename={rename}
          initiallyEditing
          onEditingComplete={() => setRenaming(false)}
          inputClassName={NAME_INPUT_CLASS_NAME}
        />
      ) : (
        // ONE select: the whole crumb — project, slash, name — is a single
        // trigger. The project reads muted and the name carries the weight,
        // so the label still says "context / subject" while there is only one
        // thing to click; changing PROJECT and changing WORKSPACE are both
        // the menu's job, through its groups.
        <Tooltip description={open ? '' : 'Switch file'}>
          <button
            ref={setTrigger}
            type='button'
            aria-haspopup='menu'
            aria-expanded={open}
            // Explicit, because the visible spans concatenate into
            // "DraftsLanding redesign" for assistive tech — the label restores
            // the separator the aria-hidden slash only draws.
            aria-label={project ? `${project.name} / ${name}` : name}
            className={NAME_TRIGGER_CLASS_NAME}
            onClick={() => setOpen((wasOpen) => !wasOpen)}
          >
            {project ? (
              <>
                <span
                  className='min-w-0 max-w-[50%] truncate font-[420] text-foreground-subtle'
                  {...REPLAY_PRIVATE}
                >
                  {projectCrumbLabel(project.name)}
                </span>
                <span
                  aria-hidden='true'
                  className='shrink-0 font-[420] text-foreground-subtle'
                >
                  /
                </span>
              </>
            ) : null}
            <span className='truncate' {...REPLAY_PRIVATE}>
              {name}
            </span>
            <ChevronDown
              aria-hidden='true'
              size={10}
              strokeWidth={1.75}
              className={cn(
                'shrink-0 text-foreground-subtle transition-transform',
                open && 'rotate-180',
              )}
            />
          </button>
        </Tooltip>
      )}

      {open && trigger ? (
        <Popover
          anchor={trigger}
          onClose={() => setOpen(false)}
          placement='bottom-start'
          gap={6}
          surface='bare'
        >
          <FloatingContainer
            role='menu'
            aria-label='Switch file'
            tone='inverted'
            className='w-[240px] p-1.5'
          >
            <div className='flex max-h-[360px] flex-col overflow-y-auto'>
              {project ? (
                <TeamWorkspaceGroups
                  teamId={project.teamId}
                  currentId={docId}
                  onOpenBeside={(workspaceId, name) => {
                    setOpen(false);
                    const ref =
                      context && documents
                        ? workspaceReferenceForCatalog(
                            context,
                            workspaceId,
                            documents,
                          )
                        : undefined;
                    editor?.openCanvasBeside(
                      {
                        workspaceId,
                        reference: ref && persistWorkspaceRef(ref),
                      },
                      name,
                    );
                  }}
                  onPick={(workspaceId) => {
                    setOpen(false);
                    if (workspaceId !== docId) {
                      navigate({ screen: 'editor', workspaceId });
                    }
                  }}
                />
              ) : null}
            </div>
            <div
              aria-hidden='true'
              className='mx-2 my-1 h-px bg-app-inverted-foreground/10'
            />
            <button
              type='button'
              role='menuitem'
              className={MENU_ROW_CLASS_NAME}
              onClick={() => {
                setOpen(false);
                requestDocumentPages();
              }}
            >
              Pages…
            </button>
            <button
              type='button'
              role='menuitem'
              className={MENU_ROW_CLASS_NAME}
              onClick={() => {
                setOpen(false);
                setRenaming(true);
              }}
            >
              <Pencil aria-hidden='true' size={14} strokeWidth={1.75} />
              Rename file
            </button>
            <button
              type='button'
              role='menuitem'
              className={MENU_ROW_CLASS_NAME}
              onClick={() => {
                setOpen(false);
                // A failed save is reported by `saveFile`, a cancelled one
                // needs no word; only a throw before it reaches here.
                const ref = getWorkspaceDocumentRef(doc);
                const exported =
                  ref && documents
                    ? exportCrystalWorkspace(ref, name, documents)
                    : exportCrystalDocument(doc, name);
                void exported.catch((error: unknown) => {
                  console.error('.crystal export error:', error);
                  notify("Couldn't export workspace. Try again.", {
                    severity: 'error',
                  });
                });
              }}
            >
              <Download aria-hidden='true' size={14} strokeWidth={1.75} />
              Export .crystal
            </button>
          </FloatingContainer>
        </Popover>
      ) : null}
    </div>
  );
}

/**
 * Every project of the team, each heading its own workspaces — the select's
 * groups. One flat menu would answer "which sibling?"; the groups answer
 * "which project, which workspace?" without a second control, which is what
 * lets the trigger's crumb collapse to one click.
 */
function TeamWorkspaceGroups({
  teamId,
  currentId,
  onPick,
  onOpenBeside,
}: {
  teamId: TeamId;
  currentId: string;
  onPick: (workspaceId: string) => void;
  onOpenBeside: (workspaceId: string, name: string) => void;
}) {
  const projects = useProjects(teamId);
  const visible =
    projects.data?.filter(
      (project) => project.teamId === teamId && project.trashedAt === null,
    ) ?? [];

  return (
    <>
      {visible.map((project) => (
        <Fragment key={project.id}>
          <div className={MENU_GROUP_LABEL_CLASS_NAME} {...REPLAY_PRIVATE}>
            {project.name}
          </div>
          <ProjectWorkspaceOptions
            teamId={teamId}
            projectId={project.id}
            currentId={currentId}
            onPick={onPick}
            onOpenBeside={onOpenBeside}
          />
        </Fragment>
      ))}
    </>
  );
}

function ProjectWorkspaceOptions({
  teamId,
  projectId,
  currentId,
  onPick,
  onOpenBeside,
}: {
  teamId: TeamId;
  projectId: ProjectId;
  currentId: string;
  onPick: (workspaceId: string) => void;
  onOpenBeside: (workspaceId: string, name: string) => void;
}) {
  const workspaces = useWorkspaceCollection({
    kind: 'project',
    teamId,
    projectId,
  });
  const visible =
    workspaces.data?.filter((workspace) => workspace.trashedAt === null) ?? [];

  return (
    <>
      {visible.map((workspace) => {
        const current = workspace.id === currentId;
        return (
          <div key={workspace.id} className='flex items-center'>
            <button
              type='button'
              role='menuitemradio'
              aria-checked={current}
              className={MENU_ROW_CLASS_NAME}
              onClick={() => onPick(workspace.id)}
            >
              <span className='min-w-0 flex-1 truncate' {...REPLAY_PRIVATE}>
                {workspace.name}
              </span>
              {current && (
                <Check aria-hidden='true' size={12} strokeWidth={2} />
              )}
            </button>
            <Tooltip text='Open beside main'>
              <button
                type='button'
                role='menuitem'
                aria-label={`Open ${workspace.name} beside main`}
                className='shrink-0 rounded-lg px-2 py-1 text-app-inverted-foreground hover:bg-app-inverted-foreground/10'
                onClick={() => onOpenBeside(workspace.id, workspace.name)}
              >
                <PanelRightOpen
                  aria-hidden='true'
                  size={14}
                  strokeWidth={1.75}
                />
              </button>
            </Tooltip>
          </div>
        );
      })}
    </>
  );
}
