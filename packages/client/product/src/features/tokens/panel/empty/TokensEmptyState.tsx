import { useRef, useState } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import { Button } from '@repo/ui-kit/buttons/Button';
import { SelectPoint3d } from '@repo/ui-kit/icons';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { insertStarterKit } from '../../shared/operations/starterKit';

/**
 * The Tokens panel with no Tokens yet (spec §4.6): one sentence on what a
 * Token is, and three ways to start — author one, import a file, or insert
 * the starter kit as a single undoable action.
 */
export function TokensEmptyState({
  onCreate,
  onImport,
}: {
  readonly onCreate: (anchor: DOMRect) => void;
  readonly onImport: () => void;
}) {
  const doc = useWorkspaceDoc();
  // The ref is the guard (a second click lands before React re-renders); the
  // state only disables the button so the wait is visible.
  const insertingRef = useRef(false);
  const [inserting, setInserting] = useState(false);
  const insert = async () => {
    if (insertingRef.current) return;
    insertingRef.current = true;
    setInserting(true);
    try {
      const result = await insertStarterKit(doc);
      if (result.ok) notify('Starter kit inserted');
      else notify(result.error, { error: true });
    } catch (error) {
      console.error('Starter kit insert failed', error);
      notify('Could not insert the starter kit.', { error: true });
    } finally {
      insertingRef.current = false;
      setInserting(false);
    }
  };
  return (
    <div className='flex flex-col items-center gap-3 px-6 py-8 text-center'>
      <SelectPoint3d
        aria-hidden='true'
        size={20}
        strokeWidth={1.5}
        className='text-foreground-muted'
      />
      <p className='text-label text-foreground-muted'>
        Tokens are named values — colours, spacing, typography — that you reuse
        across the design and change in one place.
      </p>
      <div className='flex flex-col items-stretch gap-1.5'>
        <Button
          variant='primary'
          onClick={(event) =>
            onCreate(event.currentTarget.getBoundingClientRect())
          }
        >
          Create first token
        </Button>
        <Button onClick={onImport}>Import</Button>
        <Button disabled={inserting} onClick={() => void insert()}>
          Insert starter kit
        </Button>
      </div>
    </div>
  );
}
