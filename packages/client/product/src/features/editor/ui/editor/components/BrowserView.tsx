import { Tooltip } from '@repo/ui-kit/overlays';
import './browserView.css';
import { ProjectBrowserPreview } from './ProjectBrowserPreview';
import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  AlertCircle,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Info,
  InsertPage,
  Loader2,
  Lock,
  PickElement,
  RotateCw,
  Search,
  X,
} from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { getClientHost } from '@/platform';
import type { BrowserSession } from '@/platform/BrowserHost';
import {
  createBrowserContent,
  type BrowserContentRequest,
} from '@/features/editor/core/browser/browserContent';
import { resolveBrowserInput } from '@/features/editor/core/browser/resolveBrowserInput';
import { isPanelSpacePane } from '@/features/editor/core/editor-space/panelSpacePanes';
import {
  EditorContentPresentation,
  useEditorSpace,
} from '@/features/editor/core/workspace/EditorSpaceContext';
import {
  TOP_BAR_ICON_BUTTON_CLASS_NAME,
  TOP_BAR_TEXT_BUTTON_CLASS_NAME,
} from '@/features/editor/templates/primary/topBarStyles';
import {
  CONTROL_ROW_INSET,
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_GUTTER,
} from '@/shared/app-shell/metrics';
import { BrowserStartScreen } from './BrowserStartScreen';
import { useTheme } from '@/features/editor/core/hooks/useTheme';
import {
  DEFAULT_WORK_SURFACE_COLOR,
  resolveWorkSurfaceColor,
} from '@/shared/work-surface';
import { splitPaneTileSlot } from '@/features/editor/core/hooks/useSplitPaneControl';
import {
  BROWSER_INSERT_NO_CANVAS,
  useBrowserCaptureActions,
} from '@/features/editor/core/hooks/useBrowserCaptureActions';
import { useBrowserSurface } from './useBrowserSurface';

/** Mounted by the tab owner, even while its outlet is hidden or another tab is active. */
export function BrowserView({ request }: { request: BrowserContentRequest }) {
  return request.codeProject && request.workspaceId ? (
    <ProjectBrowserPreview request={request}>
      {(startup) => <LiveBrowserView request={request} startup={startup} />}
    </ProjectBrowserPreview>
  ) : (
    <LiveBrowserView request={request} />
  );
}

function LiveBrowserView({
  request,
  startup,
}: {
  request: BrowserContentRequest;
  startup?: ReactNode;
}) {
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
      const isCodeBrowser =
        request.descriptor.paneId === 'presentation' ||
        editor?.getPresentedContent()?.adapter.descriptor.viewId ===
          request.descriptor.viewId;
      if (isCodeBrowser && !editor?.isCodePresentationActive()) return;
      const pane = editor
        ?.getPanes()
        .find((pane) =>
          pane.tabs.some(
            (tab) =>
              tab.adapter.descriptor.viewId === request.descriptor.viewId,
          ),
        );
      if (
        pane &&
        isPanelSpacePane(pane.id) &&
        pane.anchor !== editor?.getAnchor()
      )
        return;
      const openInCode = editor?.isCodePresentationActive() === true;
      const content = createBrowserContent(
        getClientHost().browser,
        (next) => <BrowserView request={next} />,
        url,
        {
          workspaceId: request.workspaceId,
          paneId: openInCode
            ? 'presentation'
            : pane && isPanelSpacePane(pane.id)
              ? pane.id
              : undefined,
        },
      );
      if (!content) return;
      if (openInCode) {
        if (!editor?.openCodeBrowser(content)) content.close();
      } else editor?.open(content);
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
      <BrowserControls
        key={sessionId}
        request={request}
        session={session}
        startup={startup}
      />
    </EditorContentPresentation>
  ) : null;
}

function BrowserControls({
  request,
  session,
  startup,
}: {
  request: BrowserContentRequest;
  session: BrowserSession;
  startup?: ReactNode;
}) {
  const editor = useEditorSpace();
  const { theme } = useTheme();
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [entry, setEntry] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const address = useRef<HTMLInputElement>(null);
  const [insertButton, setInsertButton] = useState<HTMLButtonElement | null>(
    null,
  );
  const { surface, surfaceRef, subscribeView } = useBrowserSurface(session);
  const host = getClientHost().browser;
  const {
    busy,
    destinationCount,
    destinationChoices,
    chooseDestination,
    dismissChoice,
    insert,
    listenToPicker,
  } = useBrowserCaptureActions(
    host ?? {},
    session,
    editor,
    request.descriptor.viewId,
    () => {
      // The native page fills the surface box, so its size is the pane's.
      const pane = surface.current?.getBoundingClientRect();
      return {
        width: pane?.width ?? 0,
        height: pane?.height ?? 0,
        pixelRatio: window.devicePixelRatio || 1,
      };
    },
    subscribeView,
  );
  const canPick = !!state.url && !!session.setPicking;
  const canCapture = !!state.url && !!host?.capturePage;
  const needsCanvas = canCapture && destinationCount === 0;
  const offersChoice = destinationCount > 1 || destinationChoices !== null;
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
      } else if (event.shiftKey && event.key.toLowerCase() === 'c') {
        event.preventDefault();
        event.stopPropagation();
        const snapshot = session.getSnapshot();
        if (snapshot.url) void session.setPicking?.(!snapshot.picking);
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
  /** Goes where the reader typed: an address, or a search for it. */
  const go = (input: string) => {
    focus();
    setActionError(null);
    try {
      const target = resolveBrowserInput(input);
      if (!target) return;
      void request.navigate(target).then((accepted) => {
        if (accepted)
          setEntry((current) => (current === input ? null : current));
      });
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Invalid browser address.',
      );
    }
  };
  return (
    <section
      ref={listenToPicker}
      aria-label='Browser'
      // Its own rounded container, the pane's shape, whichever pane holds it.
      className='editor-browser absolute inset-0 flex min-h-0 flex-col overflow-hidden'
      // The canvas's own default colour, so a browser beside a canvas reads
      // as the same kind of surface, in either theme.
      style={{
        borderRadius: WORK_SURFACE_CORNER_RADIUS,
        backgroundColor: resolveWorkSurfaceColor(
          DEFAULT_WORK_SURFACE_COLOR,
          theme,
        ),
      }}
      onFocusCapture={focus}
    >
      {/* The header: the toolbar, and beside it — in a split — the tile
          switching or closing this half, ruled off from the page below. */}
      <div
        className='editor-browser-chrome flex shrink-0 items-start gap-1.5 border-b border-[var(--panel-separator)]'
        style={{
          paddingInline: WORK_SURFACE_GUTTER,
          paddingTop: CONTROL_ROW_INSET,
          paddingBottom: CONTROL_ROW_INSET,
        }}
      >
        <form
          className='editor-browser-toolbar min-w-0 flex-1 px-1'
          onSubmit={(event) => {
            event.preventDefault();
            go(entry ?? state.url ?? '');
          }}
        >
          <div className='editor-browser-history flex min-w-0 flex-wrap items-center gap-1.5'>
            <Tooltip label='Back'>
              <button
                type='button'
                aria-label='Go back'
                disabled={!state.canGoBack}
                onClick={() => void session.back()}
                className={BROWSER_BUTTON_CLASS_NAME}
              >
                <ChevronLeft size={16} />
              </button>
            </Tooltip>
            <Tooltip label='Forward'>
              <button
                type='button'
                aria-label='Go forward'
                disabled={!state.canGoForward}
                onClick={() => void session.forward()}
                className={BROWSER_BUTTON_CLASS_NAME}
              >
                <ChevronRight size={16} />
              </button>
            </Tooltip>
            <Tooltip label={state.loading ? 'Stop' : 'Reload'}>
              <button
                type='button'
                aria-label={state.loading ? 'Stop loading' : 'Reload page'}
                onClick={() => {
                  setActionError(null);
                  void (state.loading ? session.stop() : session.reload());
                }}
                className={BROWSER_BUTTON_CLASS_NAME}
              >
                {state.loading ? <X size={15} /> : <RotateCw size={14} />}
              </button>
            </Tooltip>
            <Tooltip label='Select element' shortcut='⇧⌘C'>
              <button
                type='button'
                aria-label='Select element'
                aria-pressed={state.picking}
                disabled={!canPick}
                onClick={() => void session.setPicking?.(!state.picking)}
                className={cn(
                  BROWSER_BUTTON_CLASS_NAME,
                  state.picking && 'bg-app-control-hover',
                )}
              >
                <PickElement size={15} />
              </button>
            </Tooltip>
          </div>
          <div className='editor-browser-address group relative min-w-0 self-center'>
            <AddressIcon loading={state.loading} url={state.url} />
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
              // Grey at rest, like an inactive page in the strip; the
              // reader's own text once they are typing in it.
              className='h-[26px] w-full truncate rounded-[10px] bg-transparent pl-8 pr-3 text-label text-app-label-muted outline-none transition-[background-color,color] placeholder:text-app-label-muted hover:bg-app-control-hover hover:text-foreground focus:bg-app-control-hover focus:text-foreground'
            />
          </div>
          <Tooltip text={needsCanvas ? BROWSER_INSERT_NO_CANVAS : ''}>
            <span className='editor-browser-insert'>
              <Tooltip label={needsCanvas ? '' : 'Insert page'}>
                <button
                  ref={setInsertButton}
                  type='button'
                  aria-label='Insert page'
                  aria-description={
                    needsCanvas ? BROWSER_INSERT_NO_CANVAS : undefined
                  }
                  aria-haspopup={offersChoice ? 'dialog' : undefined}
                  aria-expanded={
                    offersChoice ? !!destinationChoices : undefined
                  }
                  disabled={!canCapture || needsCanvas || busy !== null}
                  onClick={() => insert('page')}
                  className={BROWSER_BUTTON_CLASS_NAME}
                >
                  {busy === 'page' ? (
                    <Loader2
                      size={15}
                      className='animate-spin motion-reduce:animate-none'
                    />
                  ) : (
                    <InsertPage size={15} />
                  )}
                </button>
              </Tooltip>
            </span>
          </Tooltip>
          <Tooltip label='Open in browser'>
            <button
              type='button'
              aria-label='Open in default browser'
              disabled={!externalUrl}
              onClick={() => void external()}
              className={cn(
                BROWSER_BUTTON_CLASS_NAME,
                'editor-browser-external',
              )}
            >
              <ExternalLink size={15} />
            </button>
          </Tooltip>
        </form>
        {/* Filled from inside the document: this view is mounted outside it. */}
        <div
          ref={splitPaneTileSlot(request.descriptor.paneId)}
          className='contents'
        />
      </div>
      {destinationChoices && insertButton ? (
        <Popover
          anchor={insertButton}
          onClose={dismissChoice}
          placement='bottom-end'
          gap={6}
          surface='bare'
          aria-label='Choose a canvas'
        >
          <FloatingContainer tone='inverted' className='w-56 p-1.5'>
            <p className='px-2.5 py-1.5 text-section-label text-app-inverted-foreground/70'>
              Insert into
            </p>
            {destinationChoices.map((destination) => {
              const workspaceName =
                destination.canvas.document.getWorkspaceMeta().workspaceName;
              const pageName = destination.page.name;
              return (
                <button
                  key={destination.canvas.descriptor.viewId}
                  type='button'
                  aria-label={`${pageName}, ${workspaceName}`}
                  onClick={() => chooseDestination(destination)}
                  className='flex w-full min-w-0 flex-col rounded-lg px-2.5 py-1.5 text-left text-section-label text-app-inverted-foreground hover:bg-app-inverted-foreground/10 focus-visible:bg-app-inverted-foreground/10'
                >
                  <span className='w-full truncate font-medium'>
                    {pageName}
                  </span>
                  <span className='w-full truncate opacity-70'>
                    {workspaceName}
                  </span>
                </button>
              );
            })}
          </FloatingContainer>
        </Popover>
      ) : null}
      {actionError ? (
        <BrowserBanner role='alert' tone='error'>
          {actionError}
        </BrowserBanner>
      ) : null}
      {state.url && !state.profilePersistent ? (
        <BrowserBanner role='status' className='editor-browser-chrome'>
          Browser data is kept for this session only.
        </BrowserBanner>
      ) : null}
      {state.notice ? (
        <BrowserBanner role='status'>{state.notice}</BrowserBanner>
      ) : null}
      {/* The native page fills this box and copies its bottom rounding —
          see `useBrowserSurface`. */}
      <div
        ref={startup === undefined ? surfaceRef : undefined}
        className='relative min-h-0 flex-1'
        style={{
          borderBottomLeftRadius: WORK_SURFACE_CORNER_RADIUS,
          borderBottomRightRadius: WORK_SURFACE_CORNER_RADIUS,
        }}
      >
        {startup ??
          (state.error ? (
            <BrowserPlaceholder
              role='alert'
              icon={<AlertTriangle size={22} aria-hidden='true' />}
              title='This page couldn’t be loaded'
              description={state.error}
            >
              <button
                type='button'
                onClick={() => {
                  setActionError(null);
                  void request.retry();
                }}
                className={TOP_BAR_TEXT_BUTTON_CLASS_NAME}
              >
                <RotateCw size={14} aria-hidden='true' className='mr-1.5' />
                Try again
              </button>
            </BrowserPlaceholder>
          ) : !state.url && state.previewTitle === undefined ? (
            <BrowserStartScreen onGo={go} />
          ) : null)}
      </div>
    </section>
  );
}

const BROWSER_BUTTON_CLASS_NAME = `${TOP_BAR_ICON_BUTTON_CLASS_NAME} disabled:pointer-events-none disabled:opacity-35`;

function AddressIcon({
  loading,
  url,
}: {
  loading: boolean;
  url: string | null | undefined;
}) {
  const className =
    'pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-app-label-muted';
  if (loading)
    return (
      <Loader2
        size={14}
        aria-hidden='true'
        className={`${className} animate-spin motion-reduce:animate-none`}
      />
    );
  // A secure page shows its lock; anything else, the search it starts.
  const Icon = url?.startsWith('https://') ? Lock : Search;
  return <Icon size={14} aria-hidden='true' className={className} />;
}

function BrowserBanner({
  role,
  tone = 'info',
  className,
  children,
}: {
  role: 'alert' | 'status';
  tone?: 'info' | 'error';
  className?: string;
  children: ReactNode;
}) {
  return (
    <p
      role={role}
      className={cn(
        'flex shrink-0 items-center gap-2 border-b border-border/60 px-3 py-1.5 text-caption',
        tone === 'error' ? 'text-foreground' : 'text-foreground-secondary',
        className,
      )}
    >
      {tone === 'error' ? (
        <AlertCircle size={13} aria-hidden='true' className='shrink-0' />
      ) : (
        <Info size={13} aria-hidden='true' className='shrink-0' />
      )}
      <span className='min-w-0 truncate'>{children}</span>
    </p>
  );
}

function BrowserPlaceholder({
  role,
  icon,
  title,
  description,
  children,
}: {
  role?: 'alert';
  icon: ReactNode;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div
      role={role}
      className='flex h-full flex-col items-center justify-center gap-4 p-6 text-center'
    >
      <span className='flex size-12 items-center justify-center rounded-full bg-[var(--panel-input-bg)] text-foreground-secondary'>
        {icon}
      </span>
      <div className='flex max-w-[280px] flex-col gap-1'>
        <p className='text-title font-medium text-foreground'>{title}</p>
        <p className='text-label text-foreground-secondary'>{description}</p>
      </div>
      {children}
    </div>
  );
}
