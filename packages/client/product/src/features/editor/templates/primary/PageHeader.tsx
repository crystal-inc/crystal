import type { ReactNode } from 'react';
import { ChevronDown } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { usePages } from '@/features/editor/core/hooks';
import { useBrowserTabs } from '@/features/editor/core/hooks/useBrowserTabs';
import { usePageHeader } from '@/features/editor/core/hooks/useEditorChrome';
import { LiveModeSwitch } from '@/features/editor/ui/live-mode/LiveModeSwitch';
import { PANE_TRAY_FILL } from '@/shared/app-shell/components/work-surface-frame/paneTray';
import { WORK_SURFACE_HEADER_HEIGHT } from '@/shared/app-shell/metrics';
import {
  HEADER_INSET,
  HEADER_ROW_CLASS_NAME,
} from '@/shared/app-shell/headerRow';
import { EditorZoomControl } from './InspectorControls';
import { PageHeaderTabs } from './PageHeaderTabs';
import { usePointerNearCanvasTop } from './usePointerNearCanvasTop';

/**
 * The row along the top of the container, over the canvas: what the container
 * shows (the canvas with what is selected on it, and the browser tabs beside it)
 * and the controls of the canvas (its mode and its zoom). An arrow in its middle
 * hides it, and one at the canvas's top edge brings it back; each is there only
 * while the pointer is.
 */
export function PageHeader() {
  const { activePageId } = usePages();
  const { active: browserTab } = useBrowserTabs();
  const { open, toggle } = usePageHeader();
  if (!open) return toggle ? <ShowHeaderArrow onClick={toggle} /> : null;
  return (
    <PageHeaderRow>
      {/* Its ends share what the arrow leaves, so the arrow keeps the middle. */}
      <div className='flex min-w-0 flex-1 basis-0 items-center gap-1'>
        <PageHeaderTabs />
      </div>
      {toggle ? (
        <HeaderArrow
          label='Hide header'
          className='opacity-0 group-hover/page-header:opacity-100 hover:bg-app-control-hover'
          iconClassName='rotate-180'
          onClick={toggle}
        />
      ) : null}
      {/* They act on the canvas, which a browser tab covers. */}
      {browserTab ? null : (
        <div
          className={cn(
            'flex min-w-max items-center justify-end gap-3',
            toggle && 'flex-1 basis-0',
          )}
        >
          <LiveModeSwitch />
          <EditorZoomControl key={activePageId} />
        </div>
      )}
    </PageHeaderRow>
  );
}

/** What a hidden header leaves: its arrow, which comes as the pointer nears the canvas's top edge. */
function ShowHeaderArrow({ onClick }: { onClick: () => void }) {
  const { near, connect } = usePointerNearCanvasTop();
  return (
    <div
      ref={connect}
      className='pointer-events-none absolute inset-x-0 top-1 flex justify-center'
    >
      <HeaderArrow
        label='Show header'
        className={cn(
          'focus-visible:translate-y-0',
          near ? 'pointer-events-auto opacity-100' : '-translate-y-1 opacity-0',
        )}
        // Bare over whatever is drawn there: its halo keeps it readable on dark.
        iconClassName='[filter:drop-shadow(0_0_1px_var(--floating-bg))_drop-shadow(0_0_1px_var(--floating-bg))]'
        onClick={onClick}
      />
    </div>
  );
}

function HeaderArrow({
  label,
  className,
  iconClassName,
  onClick,
}: {
  label: string;
  className: string;
  iconClassName?: string;
  onClick: () => void;
}) {
  return (
    <Tooltip label={label}>
      <button
        type='button'
        aria-label={label}
        className={cn(
          'flex h-5 w-12 shrink-0 items-center justify-center rounded-[6px] text-app-label-muted transition-[color,background-color,opacity,translate] duration-150 hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foreground/30',
          className,
        )}
        onClick={onClick}
      >
        <ChevronDown
          aria-hidden='true'
          size={16}
          strokeWidth={1.5}
          className={iconClassName}
        />
      </button>
    </Tooltip>
  );
}

/** The empty row: what an opening file shows before its page is known. */
export function PageHeaderRow({ children }: { children?: ReactNode }) {
  const { open } = usePageHeader();
  if (!open) return null;
  return (
    <header
      data-page-header=''
      className={cn(
        HEADER_ROW_CLASS_NAME,
        'group/page-header pointer-events-auto absolute inset-x-0 top-0 gap-3',
      )}
      style={{
        height: WORK_SURFACE_HEADER_HEIGHT,
        paddingInline: HEADER_INSET,
        background: PANE_TRAY_FILL,
      }}
    >
      {children}
    </header>
  );
}
