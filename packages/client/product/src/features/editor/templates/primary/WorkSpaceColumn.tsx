import type { ReactNode } from 'react';
import { X } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { WORK_SURFACE_HEADER_HEIGHT } from '@/shared/app-shell/metrics';
import { PANE_TRAY_FILL } from '@/shared/app-shell/components/work-surface-frame/paneTray';
import {
  Panel,
  PanelReveal,
  type PanelContextValue,
  type PanelRevealMotion,
} from '@/shared/panel';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { HEADER_ICON_BUTTON_CLASS_NAME } from '@/shared/app-shell/controls/headerButton';
import { HEADER_ROW_CLASS_NAME } from '@/shared/app-shell/headerRow';

/** Puts the close button's cross itself, not the button, over the texts below. */
const HEADER_PADDING = 12;
const COLUMN_LINE = '1px solid var(--app-hairline)';

/**
 * A column INSIDE the canvas's own container (the work surface frame's leading
 * and trailing columns): the chat left of the canvas, the open file's Tokens,
 * Components or Code right of it. The container's outline and corners wrap them all as
 * one surface, and a line divides each column from the canvas.
 */
export function WorkSpaceColumn({
  label,
  open,
  panel,
  reveal,
  children,
}: {
  label: string;
  open: boolean;
  panel: PanelContextValue;
  reveal: PanelRevealMotion;
  children: ReactNode;
}) {
  return (
    <Panel.Provider {...panel}>
      <PanelReveal
        aria-label={label}
        open={open}
        style={{ background: PANE_TRAY_FILL }}
        size={panel.state.size}
        reveal={reveal}
        handle={<Panel.ResizeHandle />}
      >
        <div
          className='flex min-h-0 min-w-0 flex-1 flex-col'
          style={
            panel.state.side === 'left'
              ? { borderRight: COLUMN_LINE }
              : { borderLeft: COLUMN_LINE }
          }
        >
          {children}
        </div>
      </PanelReveal>
    </Panel.Provider>
  );
}

/** A column's top row, level with the page header: its close button, its title, its `actions`. */
export function WorkSpaceColumnHeader({
  title,
  close,
  actions,
}: {
  title: string;
  close: {
    readonly label: string;
    readonly shortcut?: string;
    onClose(): void;
  };
  actions?: ReactNode;
}) {
  return (
    <header
      className={`${HEADER_ROW_CLASS_NAME} gap-2`}
      style={{
        height: WORK_SURFACE_HEADER_HEIGHT,
        paddingInline: HEADER_PADDING,
      }}
    >
      <Tooltip label={close.label} shortcut={close.shortcut}>
        <button
          type='button'
          className={HEADER_ICON_BUTTON_CLASS_NAME}
          onClick={close.onClose}
        >
          <X aria-hidden='true' size={16} strokeWidth={1.5} />
        </button>
      </Tooltip>
      <h2 className='min-w-0 flex-1 text-label font-[420] text-foreground'>
        <OverflowFadeText title={title}>{title}</OverflowFadeText>
      </h2>
      {actions}
    </header>
  );
}
