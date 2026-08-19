import { useModeOverrides } from '@/features/variables/shared/hooks';
import { Properties } from '../index';
import type { VariableMode } from '@repo/engine/variables';

interface ModeOverrideSectionProps {
  nodeId: string;
}

export function ModeOverrideSection({ nodeId }: ModeOverrideSectionProps) {
  const { overrides, collections, modes, setOverride } =
    useModeOverrides(nodeId);

  if (collections.size === 0) return null;

  return (
    <Properties.Section label='Mode Overrides'>
      <Properties.Stack>
        {[...collections.values()].map((collection) => {
          const collectionModes = collection.modeIds
            .map((id) => modes.get(id))
            .filter((t): t is VariableMode => t !== undefined);

          return (
            <Properties.Field key={collection.id}>
              <div className='flex items-center gap-2'>
                <span className='w-20 shrink-0 truncate text-label text-editor-label-muted'>
                  {collection.name}
                </span>
                <select
                  value={overrides[collection.id] ?? ''}
                  onChange={(e) =>
                    setOverride(collection.id, e.target.value || null)
                  }
                  className='flex-1 text-label bg-[var(--panel-input-bg)] text-[var(--foreground)] rounded-md px-1.5 py-1 border border-[var(--panel-separator)] outline-none'
                >
                  <option value=''>Inherit</option>
                  {collectionModes.map((mode) => (
                    <option key={mode.id} value={mode.id}>
                      {mode.name}
                    </option>
                  ))}
                </select>
              </div>
            </Properties.Field>
          );
        })}
      </Properties.Stack>
    </Properties.Section>
  );
}
