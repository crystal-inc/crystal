import { WORK_SURFACE_GUTTER } from '../metrics';
import { appShellStorage } from '../storage/appShellStorage';
import { APP_SHELL_STORAGE_KEYS } from '../storage/keys';
import {
  usePanelController,
  usePanelRevealMotion,
  type PanelContextValue,
  type PanelRevealMotion,
} from '@/shared/panel';

/** 228px up to the container, whose gutter is part of the column. */
export const SIDEBAR_DEFAULT_WIDTH = 228 - WORK_SURFACE_GUTTER;
export const SIDEBAR_MIN_WIDTH = 200 - WORK_SURFACE_GUTTER;
export const SIDEBAR_MAX_WIDTH = 400 - WORK_SURFACE_GUTTER;

/** Folded: a row's icon with 6px on both sides of the row, the gutter included. */
export const SIDEBAR_FOLDED_WIDTH = 44 - WORK_SURFACE_GUTTER;

const PERSISTENCE = {
  storage: appShellStorage,
  sizeKey: APP_SHELL_STORAGE_KEYS.sidebarWidth,
};

export interface SidebarPanel {
  readonly open: boolean;
  /** Absent where the sidebar does not fold. */
  readonly setOpen?: (open: boolean) => void;
  readonly panel: PanelContextValue;
  readonly reveal: PanelRevealMotion;
}

/**
 * A sidebar's width, the reader's own and kept on this device. Every window
 * reads the same one, so what stands beside the sidebar stays where it is from
 * one to the next.
 */
function useSidebarWidth(): PanelContextValue {
  return usePanelController({
    side: 'left',
    defaultSize: SIDEBAR_DEFAULT_WIDTH,
    minSize: SIDEBAR_MIN_WIDTH,
    maxSize: SIDEBAR_MAX_WIDTH,
    persistence: PERSISTENCE,
  });
}

/** A sidebar's width with the motion of its folding, which `setOpen` starts. */
export function useSidebarPanel({
  open,
  setOpen,
}: Pick<SidebarPanel, 'open' | 'setOpen'>): SidebarPanel {
  const panel = useSidebarWidth();
  const reveal = usePanelRevealMotion(
    open,
    panel.state.size,
    SIDEBAR_FOLDED_WIDTH,
  );
  return { open, setOpen, panel, reveal };
}
