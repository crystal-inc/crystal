import { useRef, useState, useSyncExternalStore } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  ArrowLeft,
  ArrowRight,
  Globe,
  Link,
  Loader2,
  RotateCw,
  X,
} from '@repo/ui-kit/icons';
import { getClientHost } from '@/platform';
import type { BrowserSession } from '@/platform/BrowserHost';
import {
  createBrowserContent,
  type BrowserContentRequest,
} from '@/features/editor/core/browser/browserContent';
import { resolveBrowserInput } from '@/features/editor/core/browser/resolveBrowserInput';
import {
  EditorContentPresentation,
  useEditorSpace,
} from '@/features/editor/core/workspace/EditorSpaceContext';
import { TOP_BAR_ICON_BUTTON_CLASS_NAME } from '@/features/editor/templates/primary/topBarStyles';
import { WORK_SURFACE_CORNER_RADIUS } from '@/shared/app-shell/metrics';
import { useBrowserSurface } from './useBrowserSurface';

/** Mounted by the tab owner, even while its outlet is hidden or another tab is active. */
export function BrowserView({ request }: { request: BrowserContentRequest }) {
  const editor = useEditorSpace();
  const { session, sessionId } = useSyncExternalStore(
    request.subscribe,
    request.getRuntimeSnapshot,
  );
  useMountEffect(() => {
    const space = editor?.space;
    const unregister = space?.register(request.adapter);
    request.start((url) => {
      if (request.signal.aborted) return;
      const content = createBrowserContent(
        getClientHost().browser,
        (next) => <BrowserView request={next} />,
        url,
      );
      if (content) editor?.open(content);
    });
    let focused = false;
    const nativeFocus = () => {
      const next = request.getSnapshot().focused;
      if (next && !focused && !request.signal.aborted)
        space?.focus(request.descriptor.viewId);
      focused = next;
    };
    const unsubscribe = request.subscribe(nativeFocus);
    nativeFocus();
    return () => {
      unsubscribe();
      unregister?.();
    };
  });
  return session ? (
    <EditorContentPresentation>
      <BrowserControls key={sessionId} request={request} session={session} />
    </EditorContentPresentation>
  ) : null;
}

function BrowserControls({
  request,
  session,
}: {
  request: BrowserContentRequest;
  session: BrowserSession;
}) {
  const editor = useEditorSpace();
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [entry, setEntry] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const address = useRef<HTMLInputElement>(null);
  const surface = useBrowserSurface(session);
  const focus = () => editor?.focus(request.descriptor.viewId);
  useMountEffect(() => {
    const releaseAddress = request.subscribeFocusAddress(() => {
      address.current?.focus();
      address.current?.select();
    });
    const keyboard = (event: KeyboardEvent) => {
      if (
        editor?.space.getFocusedViewId() !== request.descriptor.viewId ||
        !(event.metaKey || event.ctrlKey)
      )
        return;
      if (event.key.toLowerCase() === 'l') {
        event.preventDefault();
        event.stopPropagation();
        address.current?.focus();
        address.current?.select();
      } else if (event.key.toLowerCase() === 'r') {
        event.preventDefault();
        event.stopPropagation();
        void session.reload();
      }
    };
    window.addEventListener('keydown', keyboard, true);
    return () => {
      releaseAddress();
      window.removeEventListener('keydown', keyboard, true);
    };
  });
  const externalUrl = state.errorUrl ?? state.url;
  const external = async () => {
    if (!externalUrl) return;
    setActionError(null);
    try {
      await getClientHost().browser?.openExternal(externalUrl);
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : 'Could not open this page in your browser.',
      );
    }
  };
  return (
    <section
      aria-label='Browser'
      // Its own rounded container, the pane's shape, whichever pane holds it.
      className='absolute inset-0 flex min-h-0 flex-col overflow-hidden bg-[var(--app-surface-bg)]'
      style={{ borderRadius: WORK_SURFACE_CORNER_RADIUS }}
      onFocusCapture={focus}
    >
      <form
        className='flex shrink-0 items-center gap-1 border-b border-border px-2 py-2'
        onSubmit={(event) => {
          event.preventDefault();
          focus();
          setActionError(null);
          const input = entry ?? state.url ?? '';
          try {
            const target = resolveBrowserInput(input);
            if (!target) return;
            void request.navigate(target).then((accepted) => {
              if (accepted)
                setEntry((current) => (current === input ? null : current));
            });
          } catch (error) {
            setActionError(
              error instanceof Error
                ? error.message
                : 'Invalid browser address.',
            );
          }
        }}
      >
        <button
          type='button'
          aria-label='Go back'
          title='Back'
          disabled={!state.canGoBack}
          onClick={() => void session.back()}
          className={TOP_BAR_ICON_BUTTON_CLASS_NAME}
        >
          <ArrowLeft size={15} />
        </button>
        <button
          type='button'
          aria-label='Go forward'
          title='Forward'
          disabled={!state.canGoForward}
          onClick={() => void session.forward()}
          className={TOP_BAR_ICON_BUTTON_CLASS_NAME}
        >
          <ArrowRight size={15} />
        </button>
        <button
          type='button'
          aria-label={state.loading ? 'Stop loading' : 'Reload page'}
          title={state.loading ? 'Stop' : 'Reload'}
          onClick={() => {
            setActionError(null);
            void (state.loading ? session.stop() : session.reload());
          }}
          className={TOP_BAR_ICON_BUTTON_CLASS_NAME}
        >
          {state.loading ? <X size={15} /> : <RotateCw size={15} />}
        </button>
        <div className='relative min-w-0 flex-1'>
          {state.loading ? (
            <Loader2
              size={14}
              aria-hidden='true'
              className='pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 animate-spin text-foreground-secondary'
            />
          ) : (
            <Globe
              size={14}
              aria-hidden='true'
              className='pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-foreground-secondary'
            />
          )}
          <input
            ref={address}
            type='text'
            inputMode='url'
            autoCapitalize='none'
            autoCorrect='off'
            spellCheck={false}
            aria-label='Search or enter a URL'
            placeholder='Search or enter a URL'
            value={entry ?? state.url ?? state.previewTitle ?? ''}
            onChange={(event) => setEntry(event.target.value)}
            onFocus={(event) => event.currentTarget.select()}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setEntry(null);
                address.current?.blur();
                void session.focus();
              }
            }}
            className='h-[30px] w-full rounded-lg border border-transparent bg-[var(--panel-input-bg)] pl-8 pr-2 text-label text-foreground outline-none placeholder:text-foreground-secondary focus:border-foreground transition-colors'
          />
        </div>
        <button
          type='button'
          aria-label='Open in default browser'
          title='Open in browser'
          disabled={!externalUrl}
          onClick={() => void external()}
          className={TOP_BAR_ICON_BUTTON_CLASS_NAME}
        >
          <Link size={15} />
        </button>
      </form>
      {actionError ? (
        <p
          role='alert'
          className='shrink-0 px-3 py-2 text-section-label text-foreground-secondary'
        >
          {actionError}
        </p>
      ) : null}
      {state.url && !state.profilePersistent ? (
        <p
          role='status'
          className='shrink-0 px-3 py-2 text-section-label text-foreground-secondary'
        >
          Browser data is kept for this session only.
        </p>
      ) : null}
      {state.notice ? (
        <p
          role='status'
          className='shrink-0 px-3 py-2 text-section-label text-foreground-secondary'
        >
          {state.notice}
        </p>
      ) : null}
      {/* The native page fills this box and copies its bottom rounding —
          see `useBrowserSurface`. */}
      <div
        ref={surface}
        className='relative min-h-0 flex-1'
        style={{
          borderBottomLeftRadius: WORK_SURFACE_CORNER_RADIUS,
          borderBottomRightRadius: WORK_SURFACE_CORNER_RADIUS,
        }}
      >
        {state.error ? (
          <div
            role='alert'
            className='flex h-full flex-col items-center justify-center gap-3 p-5 text-label text-foreground-secondary'
          >
            <p>{state.error}</p>
            <button
              type='button'
              onClick={() => {
                setActionError(null);
                void request.retry();
              }}
              className={TOP_BAR_ICON_BUTTON_CLASS_NAME}
              aria-label='Retry page'
            >
              <RotateCw size={16} />
            </button>
          </div>
        ) : !state.url && state.previewTitle === undefined ? (
          <div className='flex h-full items-center justify-center p-5 text-label text-foreground-secondary'>
            Search or enter a URL.
          </div>
        ) : null}
      </div>
    </section>
  );
}
