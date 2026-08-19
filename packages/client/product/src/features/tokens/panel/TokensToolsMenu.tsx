import { useState } from 'react';
import { SlidersHorizontal } from '@repo/ui-kit/icons';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  CONTROL_HEIGHT,
  CONTROL_TILE_ACTIVE_CLASS,
  CONTROL_TILE_CLASS,
} from '@/shared/app-shell';
import { useCanvasTokensStore } from '@/features/editor/core/stores/canvasTokens';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { TokenSetJsonModal } from '@/features/tokens/json/components/TokenSetJsonModal';
import { exportTokens } from '../shared/operations/importExport';
import { useTokenImportPicker } from '../shared/hooks';

/** Links the trigger to the surface it opens, for `aria-controls`. */
const TOOLS_PANEL_ID = 'tokens-tools-panel';

/**
 * A disabled button never fires `onClick` — the browser drops the event before
 * it reaches the handler. The prop is still required, so this is the shape of
 * "there is no host for this yet", not an action being swallowed.
 */
const NO_HOST_YET = () => {};

interface TokensToolsMenuProps {
  /** The Set the panel's list is showing — what JSON view renders. */
  activeSetId: string | null;
}

interface ToolsActionButtonProps {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}

/**
 * One row of the tools surface. Deliberately the same shape as the canvas view
 * menu's row — an 8px-radius button on the inverted card, greyed and
 * uninteractive when disabled — because the two surfaces are the same product
 * gesture and a reader should not be able to tell them apart.
 */
function ToolsActionButton({
  label,
  onClick,
  disabled = false,
}: ToolsActionButtonProps) {
  return (
    <button
      type='button'
      disabled={disabled}
      onClick={onClick}
      className='flex h-8 w-full items-center rounded-lg px-2.5 text-left text-section-label font-medium text-app-inverted-foreground transition-colors hover:bg-app-inverted-foreground/10 focus-visible:ring-2 focus-visible:ring-app-inverted-foreground/30 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:active:bg-transparent'
    >
      {label}
    </button>
  );
}

/**
 * The Tokens panel's tools control — the button pinned to the panel's
 * bottom-right corner, and the surface it opens.
 *
 * It is the panel's home for the whole-document Token verbs, the ones that act
 * on the store rather than on a row: they do not belong in the header beside
 * "close", and they do not belong under any one section. The panel is on its way
 * to being the ONE Tokens surface, so this is where the advanced manager's
 * functions land as they move across.
 *
 * Import and Export run one shared unit each — `useTokenImportPicker` and
 * `exportTokens` — so the product keeps ONE import path and one export path
 * rather than one per surface. JSON view opens the selected Set's DTCG
 * projection in a modal, which is why this component takes the active Set: the
 * verb reads the Set the list below is showing, and only the panel knows which
 * that is.
 *
 * Settings is DISABLED rather than absent. Its host is separate work: hiding it
 * would say the panel does not do this, and wiring it to an empty handler would
 * say it does. A disabled row says the true thing, and it is a real `disabled`
 * button, so pointer, keyboard and assistive tech all agree.
 *
 * SURFACE: this is the canvas zoom control's pattern — a `Popover` positioning
 * an inverted `FloatingContainer` of plain rows — not `ContextMenu`. The two
 * controls are the same product gesture and now read as one. The trade is
 * explicit and NOT free: `ContextMenu` announced `role="menu"` and gave the rows
 * roving tabindex, arrow-key navigation and typeahead, which a popover of
 * buttons does not. What replaces it is the plainer contract the rows actually
 * are — every row its own tab stop, Enter/Space to act, Escape or an outside
 * press to dismiss, focus managed on the way in and out — plus
 * `aria-haspopup='dialog'` on the trigger so the affordance is still announced.
 * Four buttons is where that contract holds; a menu that grows submenus, or
 * enough rows for typeahead to earn its keep, wants the menu semantics back.
 */
export function TokensToolsMenu({ activeSetId }: TokensToolsMenuProps) {
  const doc = useWorkspaceDoc();
  const importPicker = useTokenImportPicker();
  const [open, setOpen] = useState(false);
  const [jsonOpen, setJsonOpen] = useState(false);
  const canvasTokensShown = useCanvasTokensStore((state) => state.shown);
  const toggleCanvasTokens = useCanvasTokensStore((state) => state.toggle);
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);

  /** Picking a tool collapses the surface, like picking any menu entry. */
  const runAndClose = (action: () => void) => () => {
    setOpen(false);
    action();
  };

  return (
    <>
      {/* The picker sits outside the surface on purpose: selecting a row
       *  collapses it, so an input mounted inside would unmount while the file
       *  dialog was still open. */}
      <input {...importPicker.inputProps} />

      <button
        ref={setTrigger}
        type='button'
        aria-haspopup='dialog'
        aria-expanded={open}
        aria-controls={TOOLS_PANEL_ID}
        onClick={() => setOpen((current) => !current)}
        style={{ height: CONTROL_HEIGHT }}
        className={cn(
          CONTROL_TILE_CLASS,
          'gap-1.5 px-2.5 text-section-label font-medium',
          // Always engaged: Tools is a primary way in, not a state readout.
          // `aria-expanded` and the surface itself still say whether it is open.
          CONTROL_TILE_ACTIVE_CLASS,
        )}
      >
        <SlidersHorizontal aria-hidden='true' size={14} strokeWidth={1.75} />
        Tools
      </button>

      {open && trigger ? (
        <Popover
          anchor={trigger}
          onClose={() => setOpen(false)}
          // The button is pinned to the panel's BOTTOM-right, so the surface
          // opens upward and hangs from the same edge.
          placement='top-end'
          gap={6}
          surface='bare'
        >
          <FloatingContainer
            as='section'
            tone='inverted'
            id={TOOLS_PANEL_ID}
            aria-label='Token tools'
            className='w-[220px] p-1.5'
          >
            {/* A view, not an edit — but this is the panel's one action
             *  surface, and putting it anywhere else would mean inventing a
             *  second. */}
            <ToolsActionButton
              label={
                canvasTokensShown ? 'Hide beside canvas' : 'Show beside canvas'
              }
              onClick={runAndClose(toggleCanvasTokens)}
            />
            <div
              aria-hidden='true'
              className='my-1 h-px bg-app-inverted-foreground/10'
            />
            <ToolsActionButton
              label='Import'
              onClick={runAndClose(importPicker.open)}
            />
            <ToolsActionButton
              label='Export'
              onClick={runAndClose(() => void exportTokens(doc))}
            />
            <div
              aria-hidden='true'
              className='mx-2 my-1 h-px bg-app-inverted-foreground/10'
            />
            <ToolsActionButton
              label='JSON view'
              onClick={runAndClose(() => setJsonOpen(true))}
            />
            <ToolsActionButton
              label='Settings'
              disabled
              onClick={NO_HOST_YET}
            />
          </FloatingContainer>
        </Popover>
      ) : null}

      <TokenSetJsonModal
        open={jsonOpen}
        setId={activeSetId}
        onClose={() => setJsonOpen(false)}
      />
    </>
  );
}
