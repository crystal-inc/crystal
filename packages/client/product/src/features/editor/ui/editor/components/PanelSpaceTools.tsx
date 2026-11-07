import { useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  File,
  Folder,
  Globe,
  LayoutGrid,
} from '@repo/ui-kit/icons';
import {
  RequireWorkspaceCatalog,
  useTabWorkspaceOptions,
  useWorkspaceCatalog,
  workspaceReferenceForCatalog,
} from '@/features/workspace-catalog';
import { useOptionalWorkspaceDocumentService } from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import { persistWorkspaceRef } from '@/features/workspace-runtime/storedWorkspaceRef';
import type { WorkspaceRef } from '@repo/workspace';
import type { PanelSpacePaneId } from '@/features/editor/core/editor-space/panelSpacePanes';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  useWorkspaceViewIdentity,
  workspaceViewIdentity,
} from '@/features/editor/core/workspace/workspaceViewIdentity';
import { WorkspaceCanvasDocument } from '@/features/editor/core/workspace/WorkspaceCanvasDocument';
import {
  useRetainWorkspaceDocument,
  type RetainWorkspaceDocument,
} from '@/features/editor/core/workspace/workspaceDocumentHandoff';
import {
  getWorkspaceEditAuthority,
  isWorkspaceEditable,
} from '@/features/editor/core/workspace/workspaceEditAuthority';

import { PanelSpaceRecent } from './PanelSpaceRecent';

const LIST_CLASS =
  'flex min-h-9 w-full items-center gap-2 rounded-[7px] px-2 text-left text-label hover:bg-app-control-hover';
const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--selection)]';
const noSubscription = () => () => {};

export function PanelSpaceTools({
  paneId,
  anchor,
  viewId,
  single,
}: {
  paneId: PanelSpacePaneId;
  anchor: string | null;
  viewId: string;
  single: boolean;
}) {
  const doc = useWorkspaceDoc();
  const actions = useEditorTabActions();
  const authority = getWorkspaceEditAuthority(doc);
  const editable = useSyncExternalStore(
    authority?.subscribe ?? noSubscription,
    () => isWorkspaceEditable(doc),
  );
  const [mode, setMode] = useState<
    | { kind: 'tools' }
    | { kind: 'pages' }
    | { kind: 'workspaces' }
    | { kind: 'external'; id: string; name: string; reference?: WorkspaceRef }
  >({ kind: 'tools' });
  const back = () =>
    setMode({ kind: mode.kind === 'external' ? 'workspaces' : 'tools' });
  const target = { paneId, anchor, viewId };
  const chooseHere = (id: string, title: string) =>
    actions.openSpacePage(target, doc.id, id, title);

  return (
    <section
      aria-label='Choose a view'
      className='absolute inset-0 flex overflow-y-auto px-4 py-5 sm:px-6'
    >
      {mode.kind === 'tools' ? (
        <div
          className={`mx-auto min-w-0 w-full ${single ? 'max-w-[510px]' : 'max-w-[390px]'}`}
        >
          <PanelSpaceRecent
            browserAvailable={actions.browserAvailable}
            onChoose={(view) => actions.openRecentView(target, view)}
          />
          <div className='@container'>
            <h2 className='mb-1 text-label font-medium text-app-label-muted'>
              Tools
            </h2>
            <div className='grid grid-cols-2 gap-1 @[360px]:grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,1.2fr)]'>
              <Tool
                icon={File}
                label='New page'
                disabled={!editable}
                onClick={() => void actions.createPage(target)}
              />
              <Tool
                icon={Folder}
                label='Open page'
                onClick={() => setMode({ kind: 'pages' })}
              />
              <Tool
                icon={Globe}
                label='New browser'
                disabled={!actions.browserAvailable}
                onClick={() => actions.openBrowser(target)}
              />
              <Tool
                icon={LayoutGrid}
                label='From workspace'
                onClick={() => setMode({ kind: 'workspaces' })}
              />
            </div>
          </div>
        </div>
      ) : (
        <div className='mx-auto min-w-0 w-full max-w-[390px]'>
          <div className='mb-2 flex items-center gap-2 text-label text-app-label-muted'>
            <button
              type='button'
              aria-label='Back'
              onClick={back}
              className='flex size-7 items-center justify-center rounded-[6px] hover:bg-app-control-hover'
            >
              <ChevronLeft size={15} aria-hidden='true' />
            </button>
            {mode.kind === 'external'
              ? mode.name
              : mode.kind === 'pages'
                ? 'Open page'
                : 'From workspace'}
          </div>
          {mode.kind === 'pages' ? (
            <PageChoices onChoose={chooseHere} />
          ) : mode.kind === 'workspaces' ? (
            <RequireWorkspaceCatalog
              pending={
                <p role='status' className='p-2 text-label'>
                  Loading workspaces…
                </p>
              }
              failed={() => (
                <p role='alert' className='p-2 text-label'>
                  Workspaces are unavailable.
                </p>
              )}
            >
              <WorkspaceChoices
                onChoose={(id, name, reference) =>
                  setMode({ kind: 'external', id, name, reference })
                }
              />
            </RequireWorkspaceCatalog>
          ) : (
            <WorkspaceCanvasDocument
              key={mode.id}
              workspaceId={mode.id}
              reference={mode.reference}
            >
              <PageChoices
                onChoose={(id, title, retainWorkspace) =>
                  actions.openSpacePage(
                    target,
                    mode.id,
                    id,
                    title,
                    mode.reference
                      ? persistWorkspaceRef(mode.reference)
                      : undefined,
                    retainWorkspace,
                  )
                }
              />
            </WorkspaceCanvasDocument>
          )}
        </div>
      )}
    </section>
  );
}

function Tool({
  icon: Icon,
  label,
  disabled,
  onClick,
}: {
  icon: typeof File;
  label: string;
  disabled?: boolean;
  onClick(): void;
}) {
  return (
    <button
      type='button'
      className={`grid min-w-0 content-start justify-items-center gap-1.5 rounded-[9px] px-0.5 py-1.5 text-center text-label hover:enabled:bg-app-control-hover disabled:opacity-45 ${FOCUS_CLASS}`}
      onClick={onClick}
      disabled={disabled}
    >
      <span className='grid size-11 place-items-center rounded-[13px] bg-app-surface [box-shadow:var(--app-surface-shadow)]'>
        <Icon size={19} aria-hidden='true' />
      </span>
      <span className='max-w-full truncate whitespace-nowrap'>{label}</span>
    </button>
  );
}

function Choice({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick(): void;
}) {
  return (
    <button type='button' className={LIST_CLASS} onClick={onClick}>
      {children}
    </button>
  );
}

function PageChoices({
  onChoose,
}: {
  onChoose(
    id: string,
    name: string,
    retainWorkspace: RetainWorkspaceDocument | undefined,
  ): void;
}) {
  const doc = useWorkspaceDoc();
  const retainWorkspace = useRetainWorkspaceDocument(doc);
  const pages = useSyncExternalStore(
    (listener) => doc.subscribePages(listener),
    () => doc.getPages(),
  );
  if (!pages.length)
    return (
      <p className='p-2 text-label text-app-label-muted'>
        No pages in this workspace.
      </p>
    );
  return pages.map((page) => (
    <Choice
      key={page.id}
      onClick={() => onChoose(page.id, page.name, retainWorkspace)}
    >
      <File
        size={14}
        className='shrink-0 text-app-label-muted'
        aria-hidden='true'
      />
      <span className='truncate'>{page.name}</span>
    </Choice>
  ));
}

function WorkspaceChoices({
  onChoose,
}: {
  onChoose(id: string, name: string, reference?: WorkspaceRef): void;
}) {
  const doc = useWorkspaceDoc();
  const identity = useWorkspaceViewIdentity();
  const catalog = useWorkspaceCatalog();
  const documents = useOptionalWorkspaceDocumentService();
  const { data, isPending, isError } = useTabWorkspaceOptions();
  const [error, setError] = useState(false);
  if (isPending)
    return (
      <p role='status' className='p-2 text-label'>
        Loading workspaces…
      </p>
    );
  if (isError)
    return (
      <p role='alert' className='p-2 text-label'>
        Workspaces are unavailable.
      </p>
    );
  const others = (data ?? []).filter((entry) => {
    if (!documents) return entry.id !== doc.id;
    try {
      return (
        workspaceViewIdentity(
          entry.id,
          workspaceReferenceForCatalog(catalog, entry.id, documents),
        ).key !== identity.key
      );
    } catch {
      return false;
    }
  });
  return (
    <>
      {error ? (
        <p role='alert' className='p-2 text-label'>
          This workspace is unavailable.
        </p>
      ) : null}
      {others.length ? (
        others.map((entry) => (
          <Choice
            key={entry.id}
            onClick={() => {
              try {
                onChoose(
                  entry.id,
                  entry.name,
                  documents
                    ? workspaceReferenceForCatalog(catalog, entry.id, documents)
                    : undefined,
                );
              } catch {
                setError(true);
              }
            }}
          >
            <LayoutGrid
              size={14}
              className='shrink-0 text-app-label-muted'
              aria-hidden='true'
            />
            <span className='truncate'>{entry.name}</span>
            <ChevronRight
              size={13}
              className='ml-auto shrink-0 text-app-label-muted'
              aria-hidden='true'
            />
          </Choice>
        ))
      ) : (
        <p className='p-2 text-label text-app-label-muted'>
          No other workspaces.
        </p>
      )}
    </>
  );
}
