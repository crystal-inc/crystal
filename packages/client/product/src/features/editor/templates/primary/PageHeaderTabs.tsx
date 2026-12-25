import { useSyncExternalStore } from 'react';
import { Globe, Loader2, PlusCircle, X } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import type {
  BrowserTab,
  BrowserTabs,
} from '@/features/editor/core/browser/browserTabs';
import { useBrowserTabs } from '@/features/editor/core/hooks/useBrowserTabs';
import { useSelectionName } from '@/features/editor/core/hooks/useSelectionName';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import {
  HEADER_BUTTON_CLASS_NAME,
  HEADER_ICON_BUTTON_CLASS_NAME,
} from '@/shared/app-shell/controls/headerButton';
import { MainCanvasScope } from './MainCanvasScope';

/** A tab is quiet until it is the one on screen, which is raised as a field is. */
const TAB_CLASS_NAME = cn(
  HEADER_BUTTON_CLASS_NAME,
  'min-w-0 shrink justify-start gap-1.5 px-2 text-app-label-muted aria-selected:bg-[var(--app-field-bg)] aria-selected:text-foreground aria-selected:[box-shadow:var(--app-control-shadow)]',
);

/**
 * What the container shows: the canvas first, then whatever the reader
 * opened beside it from the plus. While the canvas is alone it needs no tab, only
 * its path.
 */
export function PageHeaderTabs() {
  const { tabs, active, actions } = useBrowserTabs();
  if (!actions || tabs.length === 0)
    return (
      <>
        <div className='flex min-w-0 items-center gap-2 pl-2'>
          <MainCanvasScope>
            <CanvasPath />
          </MainCanvasScope>
        </div>
        {actions ? <NewTabMenu tabs={actions} /> : null}
      </>
    );
  return (
    <>
      <div
        role='tablist'
        aria-label='Canvas and browser'
        className='flex min-w-0 items-center gap-1'
      >
        <button
          type='button'
          role='tab'
          aria-selected={active === null}
          className={cn(TAB_CLASS_NAME, 'max-w-[260px]')}
          onClick={actions.showPage}
        >
          <MainCanvasScope>
            <CanvasPath canvasOnly={active !== null} />
          </MainCanvasScope>
        </button>
        {tabs.map((tab) => (
          <BrowserTabButton
            key={tab.id}
            tab={tab}
            selected={tab === active}
            onSelect={() => actions.show(tab.id)}
            onClose={() => actions.close(tab.id)}
          />
        ))}
      </div>
      <NewTabMenu tabs={actions} />
    </>
  );
}

/**
 * The canvas (its page's name is on the tab above), then what is selected on it. The
 * last step carries the weight.
 */
function CanvasPath({ canvasOnly = false }: { canvasOnly?: boolean }) {
  const selected = useSelectionName();
  const selection = canvasOnly ? null : selected;
  return (
    <>
      <span
        className={cn(
          'shrink-0 text-label',
          canvasOnly
            ? 'font-[420]'
            : selection === null
              ? 'font-medium text-foreground'
              : 'font-[420] text-foreground-subtle',
        )}
      >
        Canvas
      </span>
      {selection === null ? null : (
        <>
          <span
            aria-hidden='true'
            className='shrink-0 text-label font-[420] text-foreground-subtle'
          >
            /
          </span>
          <OverflowFadeText
            title={selection}
            className='min-w-0 text-label font-medium text-foreground'
            {...REPLAY_PRIVATE}
          >
            {selection}
          </OverflowFadeText>
        </>
      )}
    </>
  );
}

function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

function BrowserTabButton({
  tab,
  selected,
  onSelect,
  onClose,
}: {
  tab: BrowserTab;
  selected: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const { session } = tab;
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const title =
    state.title || hostOf(state.url ?? state.errorUrl ?? tab.url) || 'New tab';
  const Icon = state.loading ? Loader2 : Globe;
  return (
    <div
      className='group/tab relative flex min-w-0 max-w-[180px]'
      onAuxClick={(event) => {
        if (event.button === 1) onClose();
      }}
    >
      <button
        type='button'
        role='tab'
        aria-selected={selected}
        // Clear of the close button lying over its end.
        className={cn(TAB_CLASS_NAME, 'pr-6')}
        onClick={onSelect}
      >
        <Icon
          aria-hidden='true'
          size={14}
          strokeWidth={1.5}
          className={cn(
            'shrink-0',
            state.loading && 'animate-spin motion-reduce:animate-none',
          )}
        />
        <OverflowFadeText
          title={title}
          className={cn(
            'min-w-0 text-label',
            selected ? 'font-medium' : 'font-[420]',
          )}
          {...REPLAY_PRIVATE}
        >
          {title}
        </OverflowFadeText>
      </button>
      <button
        type='button'
        aria-label={`Close ${title}`}
        onClick={onClose}
        className={cn(
          'absolute top-0.5 right-0.5 flex size-5 items-center justify-center rounded-[5px] text-app-label-muted transition-[color,opacity] hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 group-hover/tab:opacity-100',
          !selected && 'opacity-0',
        )}
        {...REPLAY_PRIVATE}
      >
        <X aria-hidden='true' size={12} strokeWidth={1.75} />
      </button>
    </div>
  );
}

/** The plus after the tabs: what can be opened beside the canvas. */
function NewTabMenu({ tabs }: { tabs: BrowserTabs }) {
  return (
    <ContextMenu>
      <ContextMenu.ButtonTrigger
        label='New tab'
        tooltip='New tab'
        className={cn(
          HEADER_ICON_BUTTON_CLASS_NAME,
          'aria-expanded:bg-app-control aria-expanded:text-foreground',
        )}
      >
        <PlusCircle aria-hidden='true' size={14} strokeWidth={1.5} />
      </ContextMenu.ButtonTrigger>
      <ContextMenu.Content>
        <ContextMenu.Item
          icon={<Globe strokeWidth={1.5} />}
          onSelect={() => void tabs.open()}
        >
          Browser
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu>
  );
}
