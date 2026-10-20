import { useState, type ComponentPropsWithoutRef } from 'react';
import { Frame, Globe, Layers, Plus, X } from '@repo/ui-kit/icons';
import {
  FloatingFocusManager,
  FloatingPortal,
  useOverlay,
  useHover,
  useClick,
  useInteractions,
} from '@repo/ui-kit/overlays';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import {
  useEditorSpace,
  type EditorPaneContent,
} from '@/features/editor/core/workspace/EditorSpaceContext';
import { requestTabPalette } from '@/features/editor/core/editor-tabs/tabPalette';
import {
  SideViewIcon,
  useSideViewPresentation,
  type SideViewPresentation,
} from './sideViewPresentation';
import { useEditorTabs } from '@/features/editor/core/hooks/useEditorTabs';
import { TOP_BAR_ICON_BUTTON_CLASS_NAME } from '../topBarStyles';
import { PageTabLabel } from '../page-tabs/PageTabLabel';
import {
  CONTROL_ROW_INSET,
  WORK_SURFACE_GUTTER,
} from '@/shared/app-shell/metrics';
import { cn } from '@repo/ui-kit/utils/cn';

const SURFACE =
  'rounded-xl bg-[var(--floating-bg)] shadow-[var(--app-surface-shadow)]';
export function SideViewNavigation() {
  const editor = useEditorSpace();
  const { tabs, activeTabId } = useEditorTabs();
  const [trigger, setTrigger] = useState<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const {
    context,
    setFloating,
    floatingStyles,
    getReferenceProps: getOverlayReferenceProps,
    getFloatingProps: getOverlayFloatingProps,
  } = useOverlay({
    open,
    onOpenChange: setOpen,
    anchor: trigger,
    placement: 'bottom-start',
    gap: 6,
    role: 'dialog',
    dismiss: {
      outsidePress: (event) =>
        !(
          event.target instanceof Element &&
          event.target.closest('[data-side-navigation]')
        ),
    },
  });
  const hover = useHover(context, {
    mouseOnly: true,
    delay: { close: 150 },
  });
  // A click on an already-hovered trigger pins it rather than toggling it shut.
  const click = useClick(context, { stickIfOpen: true });
  const interactions = useInteractions([hover, click]);
  const referenceProps = getOverlayReferenceProps(
    interactions.getReferenceProps(),
  );

  if (!editor?.sidePaneVisible) return null;
  const current = editor.sidePane?.tabs.find(
    (tab) => tab.adapter.descriptor.viewId === editor.sidePane?.activeViewId,
  );
  const fullscreen = editor.layout.maximizedPaneId !== null;
  const mainActive = editor.layout.maximizedPaneId === 'main';
  const mainTab = tabs.find((tab) => tab.id === activeTabId);
  const mainPresentation: SideViewPresentation | null = mainTab
    ? {
        title: mainTab.title,
        loading: false,
        Icon: mainTab.resource.kind === 'browser' ? Globe : Frame,
        compact: 'both',
      }
    : null;
  return (
    <div
      className='pointer-events-auto absolute z-30 flex h-[30px] min-w-0 items-center gap-1.5'
      style={{
        top: CONTROL_ROW_INSET,
        left: WORK_SURFACE_GUTTER,
        right: WORK_SURFACE_GUTTER,
      }}
      data-side-navigation
    >
      <div
        ref={setTrigger}
        className='flex min-w-0 flex-1 items-center gap-1.5'
      >
        <button
          type='button'
          aria-label='Side views'
          title='Side views'
          aria-haspopup='dialog'
          aria-expanded={open}
          {...referenceProps}
          className={cn(TOP_BAR_ICON_BUTTON_CLASS_NAME, SURFACE)}
        >
          <Layers size={16} aria-hidden='true' />
        </button>
        {mainActive && mainPresentation ? (
          <CurrentViewButton
            presentation={mainPresentation}
            buttonProps={referenceProps}
          />
        ) : current ? (
          <CurrentSideView tab={current} buttonProps={referenceProps} />
        ) : (
          <span
            className={cn(
              SURFACE,
              'flex h-[30px] min-w-0 flex-1 items-center px-3 text-label text-foreground-secondary',
            )}
          >
            Choose a view
          </span>
        )}
      </div>
      <button
        type='button'
        aria-label='New side view'
        title='New side view'
        onClick={() => {
          setOpen(false);
          requestTabPalette('side');
        }}
        className={cn(TOP_BAR_ICON_BUTTON_CLASS_NAME, SURFACE)}
      >
        <Plus size={16} aria-hidden='true' />
      </button>
      {open && trigger ? (
        <FloatingPortal>
          <FloatingFocusManager
            context={context}
            modal={false}
            initialFocus={-1}
          >
            <div
              ref={setFloating}
              {...getOverlayFloatingProps(interactions.getFloatingProps())}
              style={{ ...floatingStyles, zIndex: 50 }}
              aria-label='Side views'
              data-popover-content
            >
              <FloatingContainer className='flex max-h-[min(420px,70vh)] w-[min(280px,calc(100vw-16px))] flex-col gap-0.5 overflow-auto p-1.5'>
                {fullscreen && mainPresentation ? (
                  <ViewRow
                    presentation={mainPresentation}
                    active={mainActive}
                    main
                    onSelect={() => {
                      editor.activateMain();
                      setOpen(false);
                    }}
                  />
                ) : null}
                {editor.sidePane?.tabs.map((tab) => (
                  <SideViewRow
                    key={tab.adapter.descriptor.viewId}
                    tab={tab}
                    active={!mainActive && tab === current}
                    onSelect={() => {
                      editor.select(tab.adapter.descriptor.viewId);
                      setOpen(false);
                    }}
                    onClose={() => editor.close(tab.adapter.descriptor.viewId)}
                  />
                ))}
                <div className='mt-1 border-t border-[var(--panel-separator)] pt-1'>
                  <button
                    type='button'
                    onClick={() => {
                      setOpen(false);
                      requestTabPalette('side');
                    }}
                    className='flex h-[30px] w-full items-center gap-2 rounded-lg px-2 text-left text-label text-foreground-secondary hover:bg-app-control-hover hover:text-foreground'
                  >
                    <Plus size={14} aria-hidden='true' />
                    New side view
                  </button>
                </div>
              </FloatingContainer>
            </div>
          </FloatingFocusManager>
        </FloatingPortal>
      ) : null}
    </div>
  );
}
function CurrentSideView({
  tab,
  buttonProps,
}: {
  tab: EditorPaneContent;
  buttonProps: ComponentPropsWithoutRef<'button'>;
}) {
  const presentation = useSideViewPresentation(tab);
  return (
    <CurrentViewButton presentation={presentation} buttonProps={buttonProps} />
  );
}
function CurrentViewButton({
  presentation,
  buttonProps,
}: {
  presentation: SideViewPresentation;
  buttonProps: ComponentPropsWithoutRef<'button'>;
}) {
  return (
    <button
      type='button'
      {...buttonProps}
      title={presentation.title}
      className={cn(
        SURFACE,
        'flex h-[30px] min-w-0 flex-1 items-center gap-2 px-3 text-left text-label text-foreground-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30',
      )}
    >
      <SideViewIcon presentation={presentation} />
      <PageTabLabel>{presentation.title}</PageTabLabel>
    </button>
  );
}
function SideViewRow({
  tab,
  active,
  onSelect,
  onClose,
}: {
  tab: EditorPaneContent;
  active: boolean;
  onSelect(): void;
  onClose(): void;
}) {
  const presentation = useSideViewPresentation(tab);
  return (
    <ViewRow
      presentation={presentation}
      active={active}
      onSelect={onSelect}
      onClose={onClose}
    />
  );
}
function ViewRow({
  presentation,
  active,
  main = false,
  onSelect,
  onClose,
}: {
  presentation: SideViewPresentation;
  active: boolean;
  main?: boolean;
  onSelect(): void;
  onClose?(): void;
}) {
  return (
    <div
      className={cn(
        'group flex h-8 min-w-0 items-center rounded-lg pr-1',
        active ? 'bg-app-control-hover' : 'hover:bg-app-control-hover',
      )}
    >
      <button
        type='button'
        aria-current={active ? 'page' : undefined}
        onClick={onSelect}
        className='flex h-full min-w-0 flex-1 items-center gap-2 px-2 text-left text-label text-foreground'
      >
        <SideViewIcon presentation={presentation} />
        <span className='min-w-0 flex-1 truncate'>{presentation.title}</span>
        {main ? (
          <span className='shrink-0 text-foreground-secondary'>Main</span>
        ) : null}
      </button>
      {onClose ? (
        <button
          type='button'
          aria-label={`Close ${presentation.title}`}
          onClick={onClose}
          className='flex size-6 shrink-0 items-center justify-center rounded-md text-foreground-secondary opacity-0 hover:bg-app-control focus-visible:opacity-100 group-hover:opacity-100'
        >
          <X size={12} aria-hidden='true' />
        </button>
      ) : null}
    </div>
  );
}
