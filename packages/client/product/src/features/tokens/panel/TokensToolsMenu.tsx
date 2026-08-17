import { SlidersHorizontal } from '@repo/ui-kit/icons';
import { Pill } from '@repo/ui-kit/containers/Pill';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { exportTokens } from '../shared/operations/importExport';
import { useTokenImportPicker } from '../shared/hooks';

/**
 * A disabled `ContextMenu.Item` never fires `onSelect` — the click handler
 * returns before reaching it. The prop is still required, so this is the shape
 * of "there is no host for this yet", not an action being swallowed.
 */
const NO_HOST_YET = () => {};

/**
 * The Tokens panel's tools control — the glass pill pinned to the panel's
 * bottom-right corner, and the menu it opens.
 *
 * It is the panel's home for the whole-document Token verbs, the ones that act
 * on the store rather than on a row: they do not belong in the header beside
 * "close", and they do not belong under any one section. The panel is on its way
 * to being the ONE Tokens surface, so this is where the advanced manager's
 * functions land as they move across.
 *
 * Import and Export run the manager's own machinery — `useTokenImportPicker`
 * and `exportTokens` — so the product keeps ONE import path and one export path
 * rather than one per surface.
 *
 * JSON view and Settings are DISABLED rather than absent. Their hosts are
 * separate work: hiding them would say the panel does not do these things, and
 * wiring them to an empty handler would say it does. A disabled row says the
 * true thing, and `ContextMenu.Item`'s disabled state is a real `disabled`
 * button, so pointer, keyboard and assistive tech all agree.
 */
export function TokensToolsMenu() {
  const doc = useWorkspaceDoc();
  const importPicker = useTokenImportPicker();

  return (
    <>
      {/* The picker sits outside the menu on purpose: selecting an item
       *  collapses the menu, so an input mounted inside it would unmount while
       *  the file dialog was still open. */}
      <input {...importPicker.inputProps} />

      <ContextMenu>
        <Pill>
          <ContextMenu.ButtonTrigger
            label='Tools'
            className='inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-label font-medium text-foreground-secondary transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
          >
            <SlidersHorizontal aria-hidden='true' size={14} />
            Tools
          </ContextMenu.ButtonTrigger>
        </Pill>

        <ContextMenu.Content>
          <ContextMenu.Item onSelect={importPicker.open}>
            Import
          </ContextMenu.Item>
          <ContextMenu.Item onSelect={() => void exportTokens(doc)}>
            Export
          </ContextMenu.Item>
          <ContextMenu.Separator />
          <ContextMenu.Item disabled onSelect={NO_HOST_YET}>
            JSON view
          </ContextMenu.Item>
          <ContextMenu.Item disabled onSelect={NO_HOST_YET}>
            Settings
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
    </>
  );
}
