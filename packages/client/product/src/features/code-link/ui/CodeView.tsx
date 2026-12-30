/**
 * `CodeView` — the open file's Code panel, right of the canvas: the
 * code projects of this file, and for each one opened in the design, how the
 * canvas and the code compare — what the design changed that the code does
 * not show yet, what the code changed that the design does not, and where
 * both changed the same thing differently. Every difference names the line of
 * code that decides it and what to change there. What changes the code itself
 * (`writer`) is there only where Crystal may do it.
 */

import { differs, type Item, type NotCarried } from '@repo/code-link/check';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Loader2 } from '@repo/ui-kit/icons';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import { usePages } from '@/features/editor/core/hooks/usePage';
import { useWorkspaceEditable } from '@/features/editor/core/hooks/useWorkspaceEditable';
import { useConfirmDialog } from '@/shared/components/ConfirmDialog';
import { ProjectFolderButton } from './ProjectFolderButton';
import {
  liveAnalysisAvailable,
  useCodeLink,
  useOpenSourcePage,
  useOpenSourceProject,
  type CodeProjectTarget,
} from '../core/useCodeLink';
import { useFileProjects } from '../core/useFileProjects';
import { useChangedSince } from '../core/useChangedSince';
import { useProjectChanges } from '../core/useProjectChanges';
import type { ProjectChanges } from '../application/compareProject';
import { editText, type Instruction } from '../application/codeInstructions';
import { keyOf, taskKey, type Conflict } from '../application/decisions';
import { attributeName, valueText } from './attributeText';

export function CodeView() {
  const doc = useWorkspaceDoc();
  const { projects, attach, error } = useFileProjects(doc);
  const open = useOpenSourceProject();
  const canEdit = useWorkspaceEditable(doc);
  return (
    <div className='flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-3'>
      <div className='flex gap-1'>
        {attach ? (
          <Button
            variant='ghost'
            disabled={attach.pending}
            onClick={() => void attach.pick()}
          >
            Attach project
          </Button>
        ) : null}
        <ProjectFolderButton
          label='Import folder'
          disabled={!canEdit}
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
      {error ? <p className='text-label text-destructive'>{error}</p> : null}
      {projects.length === 0 ? (
        <p className='text-label text-foreground-muted'>
          Choose a project folder to import its web screens as editable layers.
        </p>
      ) : null}
      {projects.map(({ project, attached, screens }) => (
        <ProjectRow
          key={project.projectId}
          target={{
            workspaceId: doc.id,
            projectId: project.projectId,
            name: project.name,
          }}
          folder={project.origin === 'folder'}
          attached={attached}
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
  const confirmReplace = () =>
    confirm({
      title: 'Replace the saved design?',
      message: `“${target.name}” already keeps a design in .crystal/design.crystal. Connecting to this page replaces that file.`,
      confirmLabel: 'Replace saved design',
      destructive: true,
    });
  const canRun = attached && liveAnalysisAvailable();
  const link = useCodeLink(target);
  const actions = useEditorTabActions();
  const changes = useProjectChanges(target);
  const { writer } = changes;
  const { activePageId: pageId } = usePages();
  const canEdit = useWorkspaceEditable(useWorkspaceDoc());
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
            disabled={!canEdit || opening}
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
            disabled={!canEdit || opening}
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
            onClick={() => void changes.connect(pageId, confirmReplace)}
          >
            {changes.work === 'connecting'
              ? 'Connecting…'
              : 'Connect to this page'}
          </Button>
        ) : null}
        {writer && canRun && pageId && changes.isVariant(pageId) ? (
          <Button
            variant='primary'
            disabled={!canEdit || opening || changes.work !== null}
            onClick={() => void writer.makeLive(pageId)}
          >
            {changes.work === 'making-live'
              ? 'Writing the code…'
              : 'Make this page live'}
          </Button>
        ) : null}
        {changes.work && changes.work !== 'asking' ? (
          <Button variant='ghost' onClick={() => changes.cancel()}>
            Cancel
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
      {changes.missing ? <Missing target={target} /> : null}
      {changes.changes ? (
        <Differences target={target} confirmReplace={confirmReplace} />
      ) : null}
    </section>
  );
}

/** Design first: what the project does not show yet of the page it is connecting to. */
function Missing({ target }: { target: CodeProjectTarget }) {
  const changes = useProjectChanges(target);
  const canEdit = useWorkspaceEditable(useWorkspaceDoc());
  const { writer } = changes;
  const { match } = changes.missing!;
  return (
    <Group
      title={`The project does not show this page yet (${match.unmet.length})`}
      hint={`${match.matched} of ${match.total} layers found in the running project. The page is the spec; the code changes.`}
    >
      {match.unmet.map((u) => (
        <Row
          key={`${u.layer}.${u.attr}`}
          name={`${u.name || u.layer} · ${u.attr === 'present' ? 'not shown' : attributeName(u.attr)}`}
          design={valueText(u.attr, u.design)}
          code={valueText(u.attr, u.code)}
          where=''
          verdict='design-ahead'
        />
      ))}
      <div className='flex flex-wrap gap-2'>
        {writer ? (
          <Button
            variant='primary'
            disabled={!canEdit || changes.work !== null}
            onClick={() => void writer.askAgentToBuild()}
          >
            {changes.work === 'asking'
              ? 'Starting an agent…'
              : 'Ask an agent to build it'}
          </Button>
        ) : null}
        <Button
          variant={writer ? 'ghost' : 'primary'}
          onClick={() => void changes.copyMissing()}
        >
          Copy the brief for an agent
        </Button>
      </div>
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
    hint: 'The code no longer shows these. Put them back in the code, or take them off the canvas too, and compare again.',
  },
] as const;

function Differences({
  target,
  confirmReplace,
}: {
  target: CodeProjectTarget;
  confirmReplace: () => Promise<boolean>;
}) {
  const changes = useProjectChanges(target);
  const { writer } = changes;
  const canEdit = useWorkspaceEditable(useWorkspaceDoc());
  const report = changes.changes!.report;
  const tokenMoves = report.tokens.filter(differs);
  const total =
    report.violations.length +
    tokenMoves.length +
    changes.notCarried.length +
    changes.agentTasks.length;
  if (total === 0) return <NothingDiffers changes={changes.changes!} />;
  const rows = [...report.violations, ...report.tokens];
  const codeBehind =
    changes.agentTasks.length > 0 ||
    rows.some((row) => row.verdict === 'design-ahead');
  const linkedPage = changes.contract?.link?.pageId;
  const connectingClears =
    changes.notCarried.length > 0 ||
    rows.some((row) => row.verdict === 'missing' || isUnset(row));
  return (
    <div className='flex flex-col gap-3'>
      {tokenMoves.length ? (
        <Group title='Tokens' hint='Named constants in the code.'>
          {tokenMoves.map((t) => (
            <Row
              key={t.path}
              name={t.path}
              design={t.design ?? '—'}
              code={t.code ?? '—'}
              where={t.where}
              verdict={t.verdict}
            >
              <WayOn row={t} how={changes.instructions.get(keyOf(t))} />
              <Settle target={target} on={t} />
            </Row>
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
                name={`${changes.nameOf(r.node)} · ${attributeName(r.attr)}`}
                design={valueText(r.attr, r.design)}
                code={valueText(r.attr, r.code)}
                where={where(r)}
                verdict={r.verdict}
              >
                <WayOn row={r} how={changes.instructions.get(keyOf(r))} />
                <Settle target={target} on={r} />
              </Row>
            ))}
          </Group>
        );
      })}
      <div className='flex flex-wrap gap-2'>
        {writer && rows.some((row) => row.verdict === 'design-ahead') ? (
          <Button
            variant='primary'
            disabled={changes.work !== null}
            onClick={() => void writer.applyToCode()}
          >
            {changes.work === 'applying'
              ? 'Writing the code…'
              : 'Apply to code'}
          </Button>
        ) : null}
        {codeBehind ? (
          <Button
            variant={writer ? 'ghost' : 'primary'}
            onClick={() => void changes.copyWork()}
          >
            Copy changes for the code
          </Button>
        ) : null}
        {rows.some((row) => row.verdict === 'code-ahead') ? (
          <Button
            variant='ghost'
            disabled={!canEdit || changes.work !== null}
            onClick={() => void changes.followCode()}
          >
            {changes.work === 'following'
              ? 'Updating the canvas…'
              : 'Follow code'}
          </Button>
        ) : null}
        {connectingClears && linkedPage ? (
          <Button
            variant='ghost'
            disabled={changes.work !== null}
            onClick={() => void changes.connect(linkedPage, confirmReplace)}
          >
            {changes.work === 'connecting'
              ? 'Connecting…'
              : 'Connect the page again'}
          </Button>
        ) : null}
      </div>
      {codeBehind && !writer ? (
        <p className='text-label text-foreground-muted'>
          Change the code as the rows say, or paste the copied changes to your
          coding agent. Then compare again.
        </p>
      ) : null}
      {changes.notCarried.length ? (
        <NotCarriedChanges changes={changes.notCarried} />
      ) : null}
      {changes.agentTasks.length ? (
        <Group
          title={`Needs a change in the code’s structure (${changes.agentTasks.length})`}
          hint='No single constant decides these; the code needs a new distinction.'
        >
          {changes.agentTasks.map((t) => (
            <p
              key={taskKey(t)}
              className='text-label text-foreground-secondary'
            >
              {t.token ??
                `${changes.nameOf(t.node)} · ${attributeName(t.attr)}`}
              : {valueText(t.attr, t.from)} → {valueText(t.attr, t.to)} —{' '}
              {t.why}
            </p>
          ))}
          {writer ? (
            <Button
              variant='primary'
              disabled={!canEdit || changes.work !== null}
              onClick={() => void writer.askAgent()}
            >
              {changes.work === 'asking'
                ? 'Starting an agent…'
                : 'Ask an agent'}
            </Button>
          ) : null}
        </Group>
      ) : null}
    </div>
  );
}

/** Layers of a list that are shown before the rest is folded away. */
const LAYERS_SHOWN = 10;

/** What the design changed that is a person's to bring into the code, one row for each layer. */
function NotCarriedChanges({ changes }: { changes: readonly NotCarried[] }) {
  const layers = new Map<string, { name: string; what: string[] }>();
  for (const { node, token, name, what } of changes) {
    const layer = layers.get(node ?? token ?? name) ?? { name, what: [] };
    layer.what.push(what);
    layers.set(node ?? token ?? name, layer);
  }
  const rows = [...layers].map(([key, { name, what }]) => (
    <li
      key={key}
      className='px-2 py-1.5 text-label text-foreground-secondary'
    >{`${name}: ${what.join('; ')}`}</li>
  ));
  return (
    <Group
      title={`Changed in the design, not carried to the code (${changes.length})`}
      hint='Change the code yourself where it should show them. A change leaves the list once the page shows it; for the ones a page cannot show, connect the page again.'
    >
      {rows.slice(0, LAYERS_SHOWN)}
      {rows.length > LAYERS_SHOWN ? (
        <li>
          <details className='text-label text-foreground-secondary'>
            <summary className='px-2 py-1.5'>
              {`and ${rows.length - LAYERS_SHOWN} more`}
            </summary>
            <ul className='flex flex-col gap-1'>{rows.slice(LAYERS_SHOWN)}</ul>
          </details>
        </li>
      ) : null}
    </Group>
  );
}

/** That the linked values were the same, as long as the file is the one that was compared. */
function NothingDiffers({
  changes: { report, revision },
}: {
  changes: ProjectChanges;
}) {
  const changed = useChangedSince(useWorkspaceDoc(), revision);
  return (
    <p className='text-label text-foreground-muted'>
      {changed
        ? 'This file changed after the last comparison. Compare with the running project to see whether something differs now.'
        : `At the last comparison, the linked values (${report.items.length}) were the same in the design and the code. What was added only in the code is not looked for.`}
    </p>
  );
}

/** Whether the code changed a value the canvas does not set, as a size inside a component. */
const isUnset = (row: Conflict): boolean =>
  row.verdict === 'code-ahead' &&
  'node' in row &&
  !row.laidOut &&
  row.design === undefined;

/** What a person changes, in the code or on the canvas, so that both show a row the same. */
function WayOn({ row, how }: { row: Conflict; how: Instruction | undefined }) {
  if (isUnset(row))
    return (
      <span className='text-label text-foreground-secondary'>
        The canvas sets no such value here. Where Follow code leaves it, change
        it on the canvas (a size inside a component: in the component), then
        connect the page again.
      </span>
    );
  const conflict = row.verdict === 'conflict';
  if (!how || !(conflict || row.verdict === 'design-ahead')) return null;
  // a change no constant makes is listed below with its reason, unless a
  // person has yet to decide on it
  if ('why' in how && !conflict) return null;
  return (
    <span className='text-label text-foreground-secondary'>
      {'why' in how
        ? `No single constant keeps the design: ${how.why}.`
        : editText(
            how.edit,
            conflict ? 'To keep the design, change' : 'Change',
          )}
    </span>
  );
}

/** The ways to settle a conflict, and the one chosen while it waits for others. */
function Settle({ target, on }: { target: CodeProjectTarget; on: Conflict }) {
  const changes = useProjectChanges(target);
  const canEdit = useWorkspaceEditable(useWorkspaceDoc());
  if (on.verdict !== 'conflict') return null;
  const { writer } = changes;
  const kept = changes.keptOn(on);
  return (
    <>
      {kept ? (
        <span className='text-label text-foreground-muted'>
          {kept === 'design'
            ? 'Design kept. The code changes once everything this constant decides is settled the same way.'
            : 'Code kept. The canvas changes once every layer that shares this value is settled the same way.'}
        </span>
      ) : null}
      <span className='flex gap-1'>
        {writer ? (
          <Button
            variant='ghost'
            disabled={changes.work !== null || kept === 'design'}
            onClick={() => void writer.keepDesign(on)}
          >
            Keep design
          </Button>
        ) : null}
        <Button
          variant='ghost'
          disabled={changes.work !== null || kept === 'code' || !canEdit}
          onClick={() => void changes.keepCode(on)}
        >
          Keep code
        </Button>
      </span>
    </>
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
  design: string;
  code: string;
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

function Value({ value: text }: { value: string }) {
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
