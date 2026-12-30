import { useConfirmDialog } from '@/shared/components/ConfirmDialog';
import { localFailureMessage } from './LocalLibraryFailure';

/**
 * The way out of a file that cannot be saved. Ask only after a quit was
 * refused because a save failed: until then nobody asked to leave.
 */
export function useQuitWithoutSaving() {
  const { confirm, element } = useConfirmDialog();
  const ask = async (error: unknown, quit: () => Promise<void>) => {
    const reason = localFailureMessage(
      error instanceof Error ? error : new Error('', { cause: error }),
    );
    const leaves = await confirm({
      title: 'Quit without saving?',
      message: `${reason} If you quit now, you will lose your latest changes.`,
      cancelLabel: 'Keep open',
      confirmLabel: 'Quit without saving',
      destructive: true,
    });
    if (leaves) await quit();
  };
  return { ask, element };
}
