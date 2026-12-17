/**
 * `CodeView` — the left-panel "Code" view (registered in `SIDEBAR_VIEWS`): the
 * code projects of this file, and for each one opened in the design, how the
 * canvas and the code compare — what the design changed that the code does
 * not show yet, what the code changed that the design does not, and where
 * both changed the same thing differently. Every difference names the line of
 * code that decides it, and each group settles in one action.
 */

import { useCallback, useSyncExternalStore } from 'react';
import type { Item } from '@repo/code-link/check';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Loader2 } from '@repo/ui-kit/icons';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useWorkspaceProjects } from '@/features/editor/core/code-projects/mutations/useWorkspaceProjects';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import { usePages } from '@/features/editor/core/hooks/usePage';
import { useConfirmDialog } from '@/shared/components/ConfirmDialog';
import { ProjectFolderButton } from './ProjectFolderButton';
import {
  pageProjectData,
  pageSourceProject,
  type SourceProject,
} from '../application/sourceLocations';
import {
  liveAnalysisAvailable,
  useCodeLink,
  useOpenSourcePage,
  useOpenSourceProject,
  type CodeProjectTarget,
} from '../core/useCodeLink';
import { useProjectChanges } from '../core/useProjectChanges';

export function CodeView() {
  const doc = useWorkspaceDoc();
  const projects = useWorkspaceProjects(doc.id);
  const { pages } = usePages();
  const open = useOpenSourceProject();
  useSyncExternalStore(
    useCallback((notify) => doc.pluginData.subscribe(notify), [doc]),
    useCallback(
      () =>
        JSON.stringify(
          doc.getPages().map(({ id }) => pageProjectData(doc, id)),
        ),
      [doc],
    ),
  );
  const visible = new Map<
    string,
    { project: SourceProject; pages: Array<{ id: string; name: string }> }
  >();
  for (const project of projects.projects)
    visible.set(project.id, {
      project: {
        projectId: project.id,
        name: project.name,
        origin: 'attached',
      },
      pages: [],
    });
  for (const page of pages) {
    const project = pageSourceProject(doc, page.id);
    if (!project) continue;
    const row = visible.get(project.projectId) ?? { project, pages: [] };
    row.pages.push(page);
    visible.set(project.projectId, row);
  }
  return (
    <div className='flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3'>
      <div className='flex items-center justify-between'>
        <strong className='text-section-label text-foreground'>Code</strong>
        <div className='flex gap-1'>
          {projects.available ? (
            <Button
              variant='ghost'
              disabled={projects.pending}
              onClick={() => void projects.pickProject()}
            >
              Attach project
            </Button>
          ) : null}
          <ProjectFolderButton
            label='Import folder'
            onSelect={(folder) =>
              open(
                {
                  workspaceId: doc.id,
                  projectId: `folder-${crypto.randomUUID()}`,
                  name: folder.name,
                },
                folder,
              )
            }
          />
        </div>
      </div>
      {projects.error ? (
        <p className='text-label text-destructive'>{projects.error}</p>
      ) : null}
      {visible.size === 0 ? (
        <p className='text-label text-foreground-muted'>
          Choose a project folder to import its web screens as editable layers.
        </p>
      ) : null}
      {[...visible.values()].map(({ project, pages: screens }) => (
        <ProjectRow
          key={project.projectId}
          target={{
            workspaceId: doc.id,
            projectId: project.projectId,
            name: project.name,
          }}
          folder={project.origin === 'folder'}
          attached={projects.projects.some((p) => p.id === project.projectId)}
          screens={screens}
        />
      ))}
    </div>
  );
}

function ProjectRow({
  target,
  folder,
  attached,
  screens,
}: {
  target: CodeProjectTarget;
  folder: boolean;
  attached: boolean;
  screens: readonly { id: string; name: string }[];
}) {
  const open = useOpenSourceProject();
  const openSourcePage = useOpenSourcePage();
  const { confirm, element } = useConfirmDialog();
  const confirmRefresh = (edited: readonly string[]) =>
    confirm({
      title: edited.length
        ? 'Replace canvas edits?'
        : 'Refresh from this folder?',
      message: edited.length
        ? `Refreshing from “${target.name}” replaces canvas edits on ${edited.join(', ')}. You can undo this refresh.`
        : `Use the selected “${target.name}” folder to refresh ${screens.map((page) => page.name).join(', ')}?`,
      confirmLabel: edited.length
        ? 'Replace edited screens'
        : 'Use selected folder',
      destructive: edited.length > 0,
    });
  const canRun = attached && liveAnalysisAvailable();
  const link = useCodeLink(target);
  const actions = useEditorTabActions();
  const changes = useProjectChanges(target);
  const { activePageId: pageId } = usePages();
  const opening = link.phase === 'running';
  return (
    <section
      className='flex flex-col gap-2 rounded-lg border border-border p-3'
      aria-label={target.name}
    >
      <div className='flex items-center gap-2'>
        <span className='min-w-0 flex-1 truncate text-section-label text-foreground'>
          {target.name}
        </span>
        {opening ? (
          <Loader2
            size={14}
            className='animate-spin motion-reduce:animate-none'
          />
        ) : null}
      </div>
      {opening ? (
        <p className='text-label text-foreground-muted'>{link.step}</p>
      ) : null}
      <div className='flex flex-wrap gap-2'>
        {folder ? (
          <ProjectFolderButton
            label='Refresh from source'
            disabled={opening}
            onSelect={(selected) => open(target, selected, confirmRefresh)}
          />
        ) : null}
        {attached ? (
          <Button
            variant='primary'
            disabled={opening}
            onClick={() => void link.open()}
          >
            Open in design
          </Button>
        ) : null}
        {attached && screens.length ? (
          <Button
            variant='ghost'
            disabled={opening}
            onClick={() => void open(target, undefined, confirmRefresh)}
          >
            Refresh from source
          </Button>
        ) : null}
        {canRun ? (
          <Button
            variant='ghost'
            disabled={opening || changes.work !== null}
            onClick={() => void changes.check()}
          >
            {changes.work === 'checking'
              ? 'Analyzing…'
              : changes.contract
                ? 'Compare with running project'
                : 'Analyze running project'}
          </Button>
        ) : null}
        {canRun && !changes.contract && pageId ? (
          <Button
            variant='ghost'
            disabled={opening || changes.work !== null}
            onClick={() => void changes.connect(pageId)}
          >
            {changes.work === 'connecting'
              ? 'Connecting…'
              : 'Connect to this page'}
          </Button>
        ) : null}
        {canRun && changes.contract && pageId && changes.isVariant(pageId) ? (
          <Button
            variant='primary'
            disabled={opening || changes.work !== null}
            onClick={() => void changes.makeLive(pageId)}
          >
            {changes.work === 'making-live'
              ? 'Writing the code…'
              : 'Make this page live'}
          </Button>
        ) : null}
        {changes.live ? (
          <Button
            variant='ghost'
            onClick={() => void actions.openBrowserPreview(changes.live!.url)}
          >
            Show live app
          </Button>
        ) : null}
      </div>
      {screens.length ? (
        <ul aria-label='Imported screens'>
          {screens.map((page) => (
            <li key={page.id}>
              <Button
                variant='ghost'
                onClick={() => openSourcePage(page.id, page.name)}
              >
                {page.name}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {link.design?.diagnostics.length ? (
        <details className='text-label text-foreground-secondary'>
          <summary>Import details ({link.design.diagnostics.length})</summary>
          <ul>
            {link.design.diagnostics.map((diagnostic, index) => (
              <li key={index}>{diagnostic}</li>
            ))}
          </ul>
        </details>
      ) : null}
      {element}
      {changes.error ? (
        <p className='text-label text-destructive'>{changes.error}</p>
      ) : null}
      {changes.missing && !changes.contract ? (
        <Missing target={target} />
      ) : null}
      {changes.changes ? <Differences target={target} /> : null}
    </section>
  );
}

/** Design first: what the project does not show yet of the page it is connecting to. */
function Missing({ target }: { target: CodeProjectTarget }) {
  const changes = useProjectChanges(target);
  const { match } = changes.missing!;
  return (
    <Group
      title={`The project does not show this page yet (${match.unmet.length})`}
      hint={`${match.matched} of ${match.total} layers found in the running project. The page is the spec; the code changes.`}
    >
      {match.unmet.map((u) => (
        <Row
          key={`${u.layer}.${u.attr}`}
          name={`${u.name || u.layer} · ${u.attr === 'present' ? 'not shown' : u.attr}`}
          design={u.design}
          code={u.code}
          where=''
          verdict='design-ahead'
        />
      ))}
      <Button
        variant='primary'
        disabled={changes.work !== null}
        onClick={() => void changes.askAgentToBuild()}
      >
        {changes.work === 'asking'
          ? 'Starting an agent…'
          : 'Ask an agent to build it'}
      </Button>
    </Group>
  );
}

const GROUPS = [
  {
    verdict: 'design-ahead',
    title: 'Design ahead',
    hint: 'The canvas changed; the code does not show it yet.',
  },
  {
    verdict: 'code-ahead',
    title: 'Code ahead',
    hint: 'The code changed; the canvas does not show it yet.',
  },
  {
    verdict: 'conflict',
    title: 'Conflicts',
    hint: 'Both changed the same thing, differently.',
  },
  {
    verdict: 'missing',
    title: 'No longer in the app',
    hint: 'The code no longer renders these layers.',
  },
] as const;

function Differences({ target }: { target: CodeProjectTarget }) {
  const changes = useProjectChanges(target);
  const doc = useWorkspaceDoc();
  const report = changes.changes!.report;
  const pageId = changes.contract?.link?.pageId;
  const nameOf = (id: string) => {
    const graph = pageId ? doc.getPage(pageId)?.sceneGraph : undefined;
    const master = changes.contract?.nodes[id]?.master;
    return (
      graph?.getNode(id)?.name ??
      (master ? graph?.getNode(master)?.name : undefined) ??
      id
    );
  };
  const tokenMoves = report.tokens.filter(
    (t) => t.verdict !== 'ok' && t.verdict !== 'agreed',
  );
  const total = report.violations.length + tokenMoves.length;
  if (total === 0)
    return (
      <p className='text-label text-foreground-muted'>
        The canvas and the code agree. {report.items.length} properties checked.
      </p>
    );
  return (
    <div className='flex flex-col gap-3'>
      {tokenMoves.length ? (
        <Group title='Tokens' hint='Named constants in the code.'>
          {tokenMoves.map((t) => (
            <Row
              key={t.path}
              name={t.path}
              design={t.design}
              code={t.code}
              where={t.where}
              verdict={t.verdict}
            />
          ))}
        </Group>
      ) : null}
      {GROUPS.map((g) => {
        const rows = report.violations.filter((v) => v.verdict === g.verdict);
        if (!rows.length) return null;
        return (
          <Group
            key={g.verdict}
            title={`${g.title} (${rows.length})`}
            hint={g.hint}
          >
            {rows.map((r) => (
              <Row
                key={`${r.node}.${r.attr}`}
                name={`${nameOf(r.node)} · ${r.attr}`}
                design={r.design}
                code={r.code}
                where={where(r)}
                verdict={r.verdict}
              >
                {g.verdict === 'conflict' ? (
                  <span className='flex gap-1'>
                    <Button
                      variant='ghost'
                      disabled={changes.work !== null}
                      onClick={() => void changes.resolve(r, 'design')}
                    >
                      Keep design
                    </Button>
                    <Button
                      variant='ghost'
                      disabled={changes.work !== null}
                      onClick={() => void changes.resolve(r, 'code')}
                    >
                      Keep code
                    </Button>
                  </span>
                ) : null}
              </Row>
            ))}
          </Group>
        );
      })}
      <div className='flex flex-wrap gap-2'>
        {report.violations.some((v) => v.verdict === 'design-ahead') ||
        report.tokens.some((t) => t.verdict === 'design-ahead') ? (
          <Button
            variant='primary'
            disabled={changes.work !== null}
            onClick={() => void changes.applyToCode()}
          >
            {changes.work === 'applying'
              ? 'Writing the code…'
              : 'Apply to code'}
          </Button>
        ) : null}
        {report.violations.some((v) => v.verdict === 'code-ahead') ||
        report.tokens.some((t) => t.verdict === 'code-ahead') ? (
          <Button
            variant='ghost'
            disabled={changes.work !== null}
            onClick={() => void changes.followCode()}
          >
            {changes.work === 'following'
              ? 'Updating the canvas…'
              : 'Follow code'}
          </Button>
        ) : null}
      </div>
      {changes.agentTasks.length ? (
        <Group
          title={`Needs a change in the code’s structure (${changes.agentTasks.length})`}
          hint='No single constant decides these; the code needs a new distinction.'
        >
          {changes.agentTasks.map((t) => (
            <p
              key={`${t.node}.${t.attr}`}
              className='text-label text-foreground-secondary'
            >
              {nameOf(t.node)} · {t.attr}: {String(t.from ?? '—')} →{' '}
              {String(t.to ?? '—')} — {t.why}
            </p>
          ))}
          <Button
            variant='primary'
            disabled={changes.work !== null}
            onClick={() => void changes.askAgent()}
          >
            {changes.work === 'asking' ? 'Starting an agent…' : 'Ask an agent'}
          </Button>
        </Group>
      ) : null}
    </div>
  );
}

function where(item: Item): string {
  const l = item.literals[0];
  return l
    ? `${l.file}:${l.line}${l.token ? ` {${l.token}}` : ''}`
    : 'decided by layout';
}

function Group({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <div className='flex flex-col gap-1'>
      <strong className='text-label text-foreground'>{title}</strong>
      <span className='text-label text-foreground-muted'>{hint}</span>
      <ul className='flex flex-col gap-1'>{children}</ul>
    </div>
  );
}

function Row({
  name,
  design,
  code,
  where: at,
  verdict,
  children,
}: {
  name: string;
  design: unknown;
  code: unknown;
  where: string;
  verdict: string;
  children?: React.ReactNode;
}) {
  return (
    <li
      className='flex flex-col gap-0.5 rounded-md px-2 py-1.5 hover:bg-foreground/5'
      data-verdict={verdict}
    >
      <span className='truncate text-label text-foreground'>{name}</span>
      <span className='text-label text-foreground-secondary'>
        design <Value value={design} /> · code <Value value={code} />
      </span>
      <span className='truncate font-mono text-[11px] text-foreground-muted'>
        {at}
      </span>
      {children}
    </li>
  );
}

function Value({ value }: { value: unknown }) {
  const text = value === undefined || value === null ? '—' : String(value);
  const isColor = /^#[0-9a-f]{6}/i.test(text);
  return (
    <span className='inline-flex items-center gap-1'>
      {isColor ? (
        <span
          aria-hidden
          className='inline-block size-2.5 rounded-sm border border-border'
          style={{ background: text }}
        />
      ) : null}
      {text}
    </span>
  );
}
