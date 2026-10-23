import { useRef, useState } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { insertStarterKit } from '../operations/starterKit';
import { STARTER_KITS } from '../presets/catalog';
import type { StarterKitId } from '../presets/types';

/** Insert the chosen preset once, with feedback and a synchronous click guard. */
export function useInsertTokenPreset() {
  const doc = useWorkspaceDoc();
  const insertingRef = useRef(false);
  const [inserting, setInserting] = useState(false);

  const insert = async (presetId: StarterKitId): Promise<boolean> => {
    if (insertingRef.current) return false;
    insertingRef.current = true;
    setInserting(true);
    try {
      const result = await insertStarterKit(doc, presetId);
      if (!result.ok) {
        notify(result.error, { severity: 'error' });
        return false;
      }
      notify(`${STARTER_KITS[presetId].name} tokens added`);
      return true;
    } catch (error) {
      console.error('Token preset insert failed', error);
      notify('Could not add the preset tokens.', { severity: 'error' });
      return false;
    } finally {
      insertingRef.current = false;
      setInserting(false);
    }
  };

  return { inserting, insert };
}
