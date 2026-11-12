import { Tooltip } from '@repo/ui-kit/overlays';
import { useLayoutEffect, useRef, useState } from 'react';
import { File, Globe, LayoutGrid } from '@repo/ui-kit/icons';
import { editorTabWorkspaceKey } from '@/features/editor/core/editor-tabs/editorTabs';
import {
  recentViewKey,
  type RecentEditorView,
} from '@/features/editor/core/editor-tabs/recentEditorViews';
import { useEditorTabs } from '@/features/editor/core/hooks/useEditorTabs';
import { usePages } from '@/features/editor/core/hooks/usePage';
import {
  useOptionalWorkspaceDocumentBinding,
  useWorkspaceDoc,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useWorkspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import { WorkspaceCanvasDocument } from '@/features/editor/core/workspace/WorkspaceCanvasDocument';
import { useOptionalWorkspaceDocumentService } from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import { getWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import { persistWorkspaceRef } from '@/features/workspace-runtime/storedWorkspaceRef';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { RecentCanvasPreview } from './RecentCanvasPreview';

const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--selection)]';
const RECENT_CHIP_CLASS =
  'flex min-h-[31px] items-center gap-1.5 rounded-[7px] bg-app-surface px-2 text-label [box-shadow:var(--app-surface-shadow)]';
const CHIP_GAP = 6;

export function PanelSpaceRecent({
  browserAvailable,
  onChoose,
}: {
  browserAvailable: boolean;
  onChoose(view: RecentEditorView): void;
}) {
  const { pages, activePageId } = usePages();
  const doc = useWorkspaceDoc();
  const binding = useOptionalWorkspaceDocumentBinding();
  const documents = useOptionalWorkspaceDocumentService();
  const { key } = useWorkspaceViewIdentity();
  const { recentViews } = useEditorTabs();

  const views = [...(recentViews?.[key] ?? [])];
  const active = pages.find((page) => page.id === activePageId);
  const ref = binding?.ref ?? getWorkspaceDocumentRef(doc);
  if (active)
    views.push({
      kind: 'canvas',
      workspaceId: doc.id,
      pageId: active.id,
      title: active.name,
      reference: ref && persistWorkspaceRef(ref),
    });

  const names = new Map(pages.map((page) => [page.id, page.name]));
  const seen = new Set<string>();
  const recent = views.flatMap<RecentEditorView>((view) => {
    const viewKey = recentViewKey(view);
    if (seen.has(viewKey)) return [];
    seen.add(viewKey);
    if (view.kind !== 'canvas') return browserAvailable ? [view] : [];
    if (editorTabWorkspaceKey(view) !== key) return [view];
    const title = names.get(view.pageId);
    return title === undefined ? [] : [{ ...view, title }];
  });

  if (!recent.length) return null;
  const featured = recent.find((view) => view.kind === 'canvas');
  const earlier = recent.filter((view) => view !== featured);
  const foreign = featured && editorTabWorkspaceKey(featured) !== key;
  let foreignReference;
  if (foreign && featured.reference) {
    try {
      foreignReference = documents?.restore(featured.reference);
    } catch {
      // The open action can report a retired workspace when selected.
    }
  }

  return (
    <div
      role='group'
      aria-label='Recent pages'
      className='mb-[18px] grid min-w-0 grid-cols-1 gap-2'
    >
      <h2 className='text-title font-medium'>Recent</h2>
      {featured && (
        <Tooltip text={featured.title}>
          <button
            type='button'
            aria-label={featured.title}
            onClick={() => onChoose(featured)}
            className={`group/recent-preview relative h-[103px] w-full overflow-hidden rounded-[10px] bg-app-surface [box-shadow:var(--app-surface-shadow)] ${FOCUS_CLASS}`}
          >
            {foreign ? (
              (!featured.reference || foreignReference) && (
                <WorkspaceCanvasDocument
                  key={recentViewKey(featured)}
                  workspaceId={featured.workspaceId}
                  reference={foreignReference}
                  quiet
                >
                  <RecentCanvasPreview pageId={featured.pageId} format='png' />
                </WorkspaceCanvasDocument>
              )
            ) : (
              <RecentCanvasPreview pageId={featured.pageId} format='png' />
            )}
            <span
              aria-hidden='true'
              className={`${RECENT_CHIP_CLASS} pointer-events-none absolute top-2 left-2 max-w-[min(200px,calc(100%-1rem))] group-hover/recent-preview:bg-app-control-hover`}
            >
              <RecentChipLabel title={featured.title} icon={File} />
            </span>
          </button>
        </Tooltip>
      )}
      {earlier.length > 0 && (
        <RecentChips views={earlier} onChoose={onChoose} />
      )}
    </div>
  );
}

function RecentChips({
  views,
  onChoose,
}: {
  views: readonly RecentEditorView[];
  onChoose(view: RecentEditorView): void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(views.length);
  useLayoutEffect(() => {
    const element = row.current!;
    const measure = () => {
      if (!element.clientWidth) {
        setCount(views.length);
        return;
      }
      let used = 0;
      let fit = 0;
      for (const chip of element.children) {
        used += chip.getBoundingClientRect().width + (fit ? CHIP_GAP : 0);
        if (used > element.clientWidth) break;
        fit++;
      }
      setCount(fit);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const chip of element.children) observer.observe(chip);
    measure();
    return () => observer.disconnect();
  }, [views]);

  return (
    <div className='-m-2 overflow-clip p-2'>
      <div ref={row} className='flex min-w-0' style={{ gap: CHIP_GAP }}>
        {views.map((view, index) => {
          const Icon =
            view.kind === 'canvas'
              ? File
              : view.kind === 'web'
                ? Globe
                : LayoutGrid;
          const title =
            view.title ||
            (view.kind === 'web' ? new URL(view.url).host || view.url : 'Page');
          return (
            <Tooltip key={recentViewKey(view)} text={title}>
              <button
                type='button'
                inert={index >= count}
                style={{ visibility: index >= count ? 'hidden' : undefined }}
                onClick={() => onChoose(view)}
                className={`${RECENT_CHIP_CLASS} max-w-[min(200px,100%)] shrink-0 hover:bg-app-control-hover ${FOCUS_CLASS}`}
              >
                <RecentChipLabel title={title} icon={Icon} />
              </button>
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
}

function RecentChipLabel({
  title,
  icon: Icon,
}: {
  title: string;
  icon: typeof File;
}) {
  return (
    <>
      <Icon
        className='shrink-0 text-app-label-muted'
        size={14}
        aria-hidden='true'
      />
      <OverflowFadeText>{title}</OverflowFadeText>
    </>
  );
}
