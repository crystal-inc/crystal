import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useKeyDown, useMountEffect } from '@repo/shared/react';
import {
  AlertCircle,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Info,
  Loader2,
  Lock,
  RotateCw,
  Search,
  X,
} from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import type {
  BrowserTab,
  BrowserTabs,
} from '@/features/editor/core/browser/browserTabs';
import { resolveBrowserInput } from '@/features/editor/core/browser/resolveBrowserInput';
import { useBrowserTabs } from '@/features/editor/core/hooks/useBrowserTabs';
import { useTheme } from '@/features/editor/core/hooks/useTheme';
import { HEADER_ICON_BUTTON_CLASS_NAME } from '@/shared/app-shell/controls/headerButton';
import {
  HEADER_INSET,
  HEADER_ROW_CLASS_NAME,
} from '@/shared/app-shell/headerRow';
import { TOP_BAR_TEXT_BUTTON_CLASS_NAME } from '@/shared/app-shell/titlebarStyles';
import { getClientHost } from '@/platform';
import { PANE_TRAY_FILL } from '@/shared/app-shell/components/work-surface-frame/paneTray';
import { WORK_SURFACE_HEADER_HEIGHT } from '@/shared/app-shell/metrics';
import {
  DEFAULT_WORK_SURFACE_COLOR,
  resolveWorkSurfaceColor,
} from '@/shared/work-surface';
import { BrowserStartScreen } from './BrowserStartScreen';
import { useBrowserSurface } from './useBrowserSurface';

/** The browser tab on screen, over the canvas and everything that acts on it. */
export function BrowserPane() {
  const { active, actions } = useBrowserTabs();
  return active && actions ? (
    <BrowserView key={active.id} tab={active} tabs={actions} />
  ) : null;
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function BrowserView({ tab, tabs }: { tab: BrowserTab; tabs: BrowserTabs }) {
  const { session } = tab;
  const { theme } = useTheme();
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [entry, setEntry] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const address = useRef<HTMLInputElement>(null);
  const surfaceRef = useBrowserSurface(session);

  const focusAddress = () => {
    address.current?.focus();
    address.current?.select();
  };
  useMountEffect(() => tab.subscribeFocusAddress(focusAddress));
  // The page answers these itself while it holds the keyboard.
  useKeyDown(
    (event) => {
      if (!event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
        return;
      const command = {
        l: focusAddress,
        r: () => void session.reload(),
        '[': () => void session.back(),
        ']': () => void session.forward(),
        t: () => tabs.open(),
        w: () => tabs.close(tab.id),
      }[event.key.toLowerCase()];
      if (!command) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) command();
    },
    true,
    true,
  );

  /** Goes where the reader typed: an address, or a search for it. */
  const go = (input: string) => {
    setActionError(null);
    try {
      const target = resolveBrowserInput(input);
      if (!target) return;
      void session.navigate(target).then(() => {
        setEntry((current) => (current === input ? null : current));
        void session.focus();
      });
    } catch (error) {
      setActionError(errorText(error, 'This address can’t be opened.'));
    }
  };
  const retry = () => {
    const target = state.errorUrl ?? state.url;
    if (target) void session.navigate(target);
    else tabs.restart(tab.id);
  };
  const externalUrl = state.errorUrl ?? state.url;
  const openExternal = async (url: string) => {
    setActionError(null);
    try {
      await getClientHost().browser?.openExternal(url);
    } catch (error) {
      setActionError(
        errorText(error, 'Could not open this page in your browser.'),
      );
    }
  };

  return (
    <section
      aria-label='Browser'
      className='pointer-events-auto absolute inset-0 flex min-h-0 flex-col overflow-hidden'
      // The canvas's own default colour, so a browser reads as the same kind
      // of surface, in either theme.
      style={{
        backgroundColor: resolveWorkSurfaceColor(
          DEFAULT_WORK_SURFACE_COLOR,
          theme,
        ),
      }}
    >
      <form
        className={cn(HEADER_ROW_CLASS_NAME, 'gap-1')}
        style={{
          height: WORK_SURFACE_HEADER_HEIGHT,
          paddingInline: HEADER_INSET,
          background: PANE_TRAY_FILL,
        }}
        onSubmit={(event) => {
          event.preventDefault();
          go(entry ?? state.url ?? '');
        }}
      >
        <BrowserButton
          label='Back'
          disabled={!state.canGoBack}
          onClick={() => void session.back()}
        >
          <ChevronLeft aria-hidden='true' size={16} />
        </BrowserButton>
        <BrowserButton
          label='Forward'
          disabled={!state.canGoForward}
          onClick={() => void session.forward()}
        >
          <ChevronRight aria-hidden='true' size={16} />
        </BrowserButton>
        <BrowserButton
          label={state.loading ? 'Stop' : 'Reload'}
          disabled={!state.loading && !externalUrl}
          onClick={() => {
            setActionError(null);
            if (state.loading) void session.stop();
            else if (state.error) retry();
            else void session.reload();
          }}
        >
          {state.loading ? (
            <X aria-hidden='true' size={15} />
          ) : (
            <RotateCw aria-hidden='true' size={14} />
          )}
        </BrowserButton>
        <div className='relative mx-1 min-w-0 flex-1'>
          <AddressIcon loading={state.loading} url={state.url} />
          <input
            ref={address}
            type='text'
            inputMode='url'
            autoCapitalize='none'
            autoCorrect='off'
            spellCheck={false}
            aria-label='Address'
            placeholder='Search or enter a URL'
            value={entry ?? state.errorUrl ?? state.url ?? ''}
            onChange={(event) => setEntry(event.target.value)}
            onFocus={(event) => event.currentTarget.select()}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return;
              setEntry(null);
              event.currentTarget.blur();
              void session.focus();
            }}
            className='h-6 w-full truncate rounded-[6px] bg-[var(--app-field-bg)] shadow-[var(--app-control-shadow)] pr-3 pl-8 text-label text-foreground-secondary outline-none transition-colors placeholder:text-app-label-muted hover:text-foreground focus:text-foreground focus-visible:ring-2 focus-visible:ring-foreground/30'
            {...REPLAY_PRIVATE}
          />
        </div>
        <BrowserButton
          label='Open in your browser'
          disabled={!externalUrl}
          onClick={() => {
            if (externalUrl) void openExternal(externalUrl);
          }}
        >
          <ExternalLink aria-hidden='true' size={15} />
        </BrowserButton>
      </form>
      {actionError ? (
        <BrowserBanner role='alert'>{actionError}</BrowserBanner>
      ) : null}
      {state.url && !state.profilePersistent ? (
        <BrowserBanner role='status'>
          Browser data is kept for this session only.
        </BrowserBanner>
      ) : null}
      {state.notice ? (
        <BrowserBanner role='status'>{state.notice}</BrowserBanner>
      ) : null}
      {/* The native page fills this box: see `useBrowserSurface`. */}
      <div ref={surfaceRef} className='relative min-h-0 flex-1'>
        {state.error ? (
          <BrowserFailure description={state.error} onRetry={retry} />
        ) : !state.url && !tab.url ? (
          <BrowserStartScreen onGo={go} />
        ) : null}
      </div>
    </section>
  );
}

function BrowserButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip label={label}>
      <button
        type='button'
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        className={cn(
          HEADER_ICON_BUTTON_CLASS_NAME,
          'disabled:pointer-events-none disabled:opacity-40',
        )}
      >
        {children}
      </button>
    </Tooltip>
  );
}

function AddressIcon({
  loading,
  url,
}: {
  loading: boolean;
  url: string | null;
}) {
  const className =
    'pointer-events-none absolute left-2.5 top-1/2 z-10 -translate-y-1/2 text-app-label-muted';
  if (loading)
    return (
      <Loader2
        size={14}
        aria-hidden='true'
        className={cn(className, 'animate-spin motion-reduce:animate-none')}
      />
    );
  // A secure page shows its lock; anything else, the search it starts.
  const Icon = url?.startsWith('https://') ? Lock : Search;
  return <Icon size={14} aria-hidden='true' className={className} />;
}

function BrowserBanner({
  role,
  children,
}: {
  role: 'alert' | 'status';
  children: ReactNode;
}) {
  const Icon = role === 'alert' ? AlertCircle : Info;
  return (
    <p
      role={role}
      className={cn(
        'flex shrink-0 items-center gap-2 px-3 py-1.5 text-caption [box-shadow:inset_0_-1px_var(--app-hairline)]',
        role === 'alert' ? 'text-foreground' : 'text-foreground-secondary',
      )}
      style={{ background: PANE_TRAY_FILL }}
    >
      <Icon size={13} aria-hidden='true' className='shrink-0' />
      <span className='min-w-0 truncate'>{children}</span>
    </p>
  );
}

function BrowserFailure({
  description,
  onRetry,
}: {
  description: string;
  onRetry: () => void;
}) {
  return (
    <div
      role='alert'
      className='flex h-full flex-col items-center justify-center gap-4 p-6 text-center'
    >
      <AlertTriangle
        size={22}
        aria-hidden='true'
        className='text-foreground-secondary'
      />
      <div className='flex max-w-[280px] flex-col gap-1'>
        <p className='text-title font-medium text-foreground'>
          This page couldn’t be loaded
        </p>
        <p className='text-label text-foreground-secondary'>{description}</p>
      </div>
      <button
        type='button'
        onClick={onRetry}
        className={TOP_BAR_TEXT_BUTTON_CLASS_NAME}
      >
        Try again
      </button>
    </div>
  );
}
