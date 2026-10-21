import { PageAgentWorkIndicator } from '@/features/agent/ui/PageAgentWorkIndicator';
import { useSyncExternalStore } from 'react';
import { Pen, File, Globe, Loader2, PlusSquare } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import type { EditorPaneContent } from '@/features/editor/core/workspace/EditorSpaceContext';

const EMPTY_METADATA = { title: '', loading: false };
const noopSubscribe = () => () => {};
const emptyMetadata = () => EMPTY_METADATA;

export interface SideViewPresentation {
  /** What the view is called right now — live metadata first, then its saved title. */
  readonly title: string;
  readonly loading: boolean;
  /** The view's resource kind, as an icon; a spinner while it loads. */
  readonly Icon: typeof Pen;
  /**
   * What a compact label shows. An empty view to choose from is just its
   * icon; a canvas is a PAGE, named like the page tabs beside it, without
   * one; anything else — a browser — carries both.
   */
  readonly compact: 'icon' | 'title' | 'both';
}

/**
 * How one side view presents itself in chrome: its live title and its icon.
 *
 * Every surface that names a side view — the side tab strip, the split tab's
 * right half, the split tab's view menu — reads it here, so a view cannot be
 * called one thing in the strip and another in the menu beside it.
 */
export function useSideViewPresentation(
  tab: EditorPaneContent,
): SideViewPresentation {
  const metadata = useSyncExternalStore(
    tab.adapter.subscribeMetadata ?? noopSubscribe,
    tab.adapter.getMetadata ?? emptyMetadata,
  );
  const loading = metadata.loading === true;
  const kind = tab.adapter.descriptor.resource.kind;
  return {
    compact:
      kind === 'tools'
        ? 'icon'
        : tab.adapter.canvasSession && !loading
          ? 'title'
          : 'both',
    title: metadata.title || tab.title || 'Untitled view',
    loading,
    Icon: loading
      ? Loader2
      : tab.adapter.descriptor.resource.kind === 'tools'
        ? PlusSquare
        : tab.adapter.descriptor.resource.kind === 'browser'
          ? Globe
          : tab.adapter.canvasSession
            ? Pen
            : File,
  };
}

export function SideViewIcon({
  presentation,
  className,
}: {
  presentation: SideViewPresentation;
  className?: string;
}) {
  const { Icon, loading } = presentation;
  return (
    <Icon
      aria-hidden='true'
      size={13}
      strokeWidth={1.75}
      className={cn('shrink-0', loading && 'animate-spin', className)}
    />
  );
}

/** The page indicator also follows foreign document canvases held in side views. */
export function SideViewAgentWorkIndicator({
  tab,
}: {
  tab: EditorPaneContent;
}) {
  const canvas = tab.adapter.canvasSession?.();
  if (
    !canvas ||
    canvas.signal.aborted ||
    !canvas.binding.state.scene.getState().graph
  )
    return null;
  return (
    <PageAgentWorkIndicator
      document={canvas.document}
      pageId={canvas.binding.getPage().id}
    />
  );
}
