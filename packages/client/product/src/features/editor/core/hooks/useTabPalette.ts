import { SPACES_ENABLED } from '../editor-tabs/spacesEnabled';
import { useCodeProjectOptions } from '../queries/useCodeProjectOptions';
import { detectBrowserUrl } from '../browser/detectBrowserUrl';
import { palettePreview } from '../editor-tabs/palettePreview';
import { useOpenEditorPages } from './useOpenEditorPages';
import { useState, useSyncExternalStore } from 'react';
import type { WorkspaceSummary } from '@repo/workspace';
import { useTabWorkspaceOptions } from '@/features/workspace-catalog';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { useEditorTabs } from './useEditorTabs';
import { getClientHost } from '@/platform';
import {
  isWorkspaceEditable,
  getWorkspaceEditAuthority,
} from '../workspace/workspaceEditAuthority';
import type { useEditorTabActions } from './useEditorTabActions';

export type TabPaletteMode =
  | { kind: 'start' }
  | { kind: 'workspaces' }
  | { kind: 'pages'; workspace?: WorkspaceSummary };
export interface TabPaletteItem {
  id: string;
  kind:
    | 'code-project'
    | 'more-code-projects'
    | 'new-space'
    | 'new-page'
    | 'more-pages'
    | 'new-browser'
    | 'workspace'
    | 'page'
    | 'other-workspaces';
  title: string;
  detail: string;
  section: string;
  disabled?: boolean;
  url?: string;
  workspaceId?: string;
  workspaceName?: string;
  pageId?: string;
  workspace?: WorkspaceSummary;
  projectId?: string;
}
const noSubscribe = () => () => {};
export function useTabPalette({
  mode,
  onMode,
  onClose,
  actions,
  currentWorkspaceId,
}: {
  mode: TabPaletteMode;
  onMode(mode: TabPaletteMode): void;
  onClose(): void;
  actions: ReturnType<typeof useEditorTabActions>;
  currentWorkspaceId: string;
}) {
  const doc = useWorkspaceDoc();
  const { tabs } = useEditorTabs();
  const openedPages = useOpenEditorPages();
  const catalog = useTabWorkspaceOptions();
  const codeProjects = useCodeProjectOptions(currentWorkspaceId);
  const pages = useSyncExternalStore(doc.subscribePages.bind(doc), () =>
    doc.getUserPages(),
  );
  const authority = getWorkspaceEditAuthority(doc);
  const editable = useSyncExternalStore(
    authority?.subscribe ?? noSubscribe,
    () => isWorkspaceEditable(doc),
  );
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const [expanded, setExpanded] = useState({
    pages: false,
    workspaces: false,
    projects: false,
  });
  const [error, setError] = useState<string | null>(null);
  const needle = query.trim().toLocaleLowerCase();
  const workspaces = catalog.data ?? [];
  const currentName =
    workspaces.find((workspace) => workspace.id === currentWorkspaceId)?.name ??
    'current workspace';
  // Every browser, Space and code-project preview opens a Space.
  const browserUrl =
    SPACES_ENABLED && mode.kind === 'start' ? detectBrowserUrl(query) : null;
  const items: TabPaletteItem[] = [];
  if (SPACES_ENABLED && mode.kind === 'start') {
    const projects = (codeProjects.data ?? []).filter(
      (project) => !needle || project.name.toLocaleLowerCase().includes(needle),
    );
    const ordered = [...projects].sort(
      (a, b) =>
        Number(b.workspaceId === currentWorkspaceId) -
          Number(a.workspaceId === currentWorkspaceId) ||
        a.name.localeCompare(b.name),
    );
    const preview = palettePreview(ordered, expanded.projects || !!needle);
    for (const project of preview.items) {
      const workspaceId = project.workspaceId ?? currentWorkspaceId;
      const workspaceName = workspaces.find(
        (entry) => entry.id === workspaceId,
      )?.name;
      items.push({
        id: `code-project:${workspaceId}:${project.id}`,
        kind: 'code-project',
        title: project.name,
        detail:
          workspaceId === currentWorkspaceId
            ? 'Preview · This canvas'
            : `Preview · ${workspaceName ?? 'Another canvas'}`,
        section:
          workspaceId === currentWorkspaceId
            ? 'Code projects · This canvas'
            : 'Other code projects',
        projectId: project.id,
        workspaceId,
        disabled: !getClientHost().browser,
      });
    }
    if (preview.remaining)
      items.push({
        id: 'more-code-projects',
        kind: 'more-code-projects',
        title: 'More code projects…',
        detail: `Show ${preview.remaining} more`,
        section: 'Code projects',
      });
  }
  if (browserUrl)
    items.push({
      id: 'open-browser-url',
      kind: 'new-browser',
      title: 'Open in browser',
      detail: browserUrl,
      url: browserUrl,
      section: 'Browser',
      disabled: !actions.browserAvailable,
    });
  if (mode.kind === 'start' && !needle)
    items.push({
      id: 'new-page',
      kind: 'new-page',
      title: 'New page',
      detail: `In ${currentName}`,
      section: 'Open or create',
      disabled: !editable,
    });
  if (SPACES_ENABLED && mode.kind === 'start' && 'new space'.includes(needle))
    items.push({
      id: 'new-space',
      kind: 'new-space',
      title: 'New Space',
      detail: 'Start with two empty panels',
      section: 'Open or create',
    });
  if (SPACES_ENABLED && mode.kind === 'start' && 'new browser'.includes(needle))
    items.push({
      id: 'new-browser',
      kind: 'new-browser',
      title: 'New browser',
      detail: actions.browserAvailable ? 'Open in a new Space' : 'Desktop only',
      section: 'Open or create',
      disabled: !actions.browserAvailable,
    });
  if (mode.kind === 'start' && !needle) {
    const pagePreview = palettePreview(pages, expanded.pages);
    for (const page of pagePreview.items)
      items.push({
        id: JSON.stringify([doc.id, page.id]),
        kind: 'page',
        title: page.name,
        detail: currentName,
        section: 'Existing pages',
        workspaceId: doc.id,
        workspaceName: currentName,
        pageId: page.id,
      });
    if (pagePreview.remaining)
      items.push({
        id: 'more-pages',
        kind: 'more-pages',
        title: 'More pages…',
        detail: `Show ${pagePreview.remaining} more`,
        section: 'Existing pages',
      });
    const recentWorkspaces = workspaces.filter(
      (workspace) =>
        workspace.id !== currentWorkspaceId && workspace.lastOpenedAt !== null,
    );
    const workspacePreview = palettePreview(
      recentWorkspaces,
      expanded.workspaces,
    );
    for (const workspace of workspacePreview.items)
      items.push({
        id: workspace.id,
        kind: 'workspace',
        title: workspace.name,
        detail: 'Workspace',
        section: 'Recent workspaces',
        workspace,
      });
    if (workspacePreview.remaining)
      items.push({
        id: 'other-workspaces',
        kind: 'other-workspaces',
        title: 'More workspaces…',
        detail: `Show ${workspacePreview.remaining} more`,
        section: 'Recent workspaces',
      });
  } else {
    if (mode.kind !== 'workspaces') {
      const found = new Set<string>();
      for (const page of pages) {
        const name =
          mode.kind === 'pages' && mode.workspace
            ? mode.workspace.name
            : (workspaces.find((workspace) => workspace.id === doc.id)?.name ??
              'Current workspace');
        const id = JSON.stringify([doc.id, page.id]);
        if (!needle || page.name.toLocaleLowerCase().includes(needle)) {
          found.add(id);
          items.push({
            id,
            kind: 'page',
            title: page.name,
            detail: `${name} · Page`,
            section: 'Pages',
            workspaceId: doc.id,
            workspaceName: name,
            pageId: page.id,
          });
        }
      }
      if (mode.kind === 'start')
        for (const page of openedPages) {
          const id = JSON.stringify([page.workspaceId, page.pageId]);
          if (found.has(id) || !page.name.toLocaleLowerCase().includes(needle))
            continue;
          found.add(id);
          const workspaceName =
            workspaces.find((workspace) => workspace.id === page.workspaceId)
              ?.name ?? 'Workspace';
          items.push({
            id,
            kind: 'page',
            title: page.name,
            detail: workspaceName + ' · Page',
            section: 'Pages',
            workspaceId: page.workspaceId,
            workspaceName,
            pageId: page.pageId,
          });
        }
      if (mode.kind === 'start')
        for (const tab of tabs) {
          if (tab.resource.kind !== 'canvas') continue;
          const id = JSON.stringify([
            tab.resource.workspaceId,
            tab.resource.pageId,
          ]);
          if (
            !found.has(id) &&
            tab.title.toLocaleLowerCase().includes(needle)
          ) {
            found.add(id);
            items.push({
              id,
              kind: 'page',
              title: tab.title,
              detail: `${tab.workspaceName ?? 'Workspace'} · Page`,
              section: 'Pages',
              workspaceId: tab.resource.workspaceId,
              workspaceName: tab.workspaceName,
              pageId: tab.resource.pageId,
            });
          }
        }
    }
    if (mode.kind !== 'pages')
      for (const workspace of workspaces) {
        if (!needle || workspace.name.toLocaleLowerCase().includes(needle))
          items.push({
            id: workspace.id,
            kind: 'workspace',
            title: workspace.name,
            detail: 'Workspace',
            section: 'Workspaces',
            workspace,
          });
      }
    if (mode.kind === 'start')
      items.push({
        id: 'new-page',
        kind: 'new-page',
        title: query.trim() ? `New page “${query.trim()}”` : 'New page',
        detail: `In ${currentName}`,
        section: 'Create',
        disabled: !editable,
      });
  }
  const available = items.filter((item) => !item.disabled);
  const active = available[Math.min(selected, available.length - 1)];
  const select = (item: TabPaletteItem) => {
    if (item.disabled) return;
    setError(null);
    if (item.kind === 'code-project' && item.projectId && item.workspaceId) {
      void actions
        .openCodeProject({
          id: item.projectId,
          workspaceId: item.workspaceId,
        })
        .then((opened) => {
          if (opened) onClose();
          else setError('No web preview is available for this project.');
        });
      return;
    }
    if (item.kind === 'more-code-projects') {
      setExpanded((previous) => ({ ...previous, projects: true }));
      return;
    }
    if (item.kind === 'workspace' && item.workspace) {
      onMode({ kind: 'pages', workspace: item.workspace });
      return;
    }
    if (item.kind === 'other-workspaces') {
      setExpanded((previous) => ({ ...previous, workspaces: true }));
      return;
    }
    if (item.kind === 'more-pages') {
      setExpanded((previous) => ({ ...previous, pages: true }));
      return;
    }
    if (item.kind === 'page' && item.workspaceId && item.pageId) {
      actions.openPage(
        item.workspaceId,
        item.pageId,
        item.title,
        item.workspaceName,
      );
      onClose();
      return;
    }
    if (item.kind === 'new-browser') {
      if (actions.openBrowser('main', item.url ?? null)) onClose();
      return;
    }
    if (item.kind === 'new-space') {
      if (actions.openSpace()) onClose();
      return;
    }
    if (item.kind === 'new-page') {
      // Admission happens only after confirmation. Dismissing the palette cannot
      // create a page; this existing document action owns any admitted mutation.
      onClose();
      void actions
        .createPage('main', query.trim() || undefined)
        .catch((cause) => {
          // The action layer reports failures; do not reopen an obsolete palette.
          console.error('Create page failed:', cause);
        });
    }
  };
  return {
    query,
    items,
    active,
    error,
    loading: catalog.isPending,
    failed: catalog.isError,
    projectsLoading: codeProjects.isFetching,
    projectsFailed: codeProjects.isError,
    changeQuery: (value: string) => {
      setQuery(value);
      setSelected(0);
    },
    move: (delta: number) =>
      setSelected((index) =>
        available.length
          ? (index + delta + available.length) % available.length
          : 0,
      ),
    select,
    onClose,
  };
}
