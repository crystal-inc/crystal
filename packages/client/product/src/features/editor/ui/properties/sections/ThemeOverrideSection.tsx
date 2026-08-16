import { useThemeOverrides } from '@/features/tokens/shared/hooks';
import { Properties } from '../index';
import type { Theme } from '@repo/engine/tokens';

interface ThemeOverrideSectionProps {
  nodeId: string;
}

export function ThemeOverrideSection({ nodeId }: ThemeOverrideSectionProps) {
  const { overrides, themeGroups, themes, setOverride } =
    useThemeOverrides(nodeId);

  if (themeGroups.size === 0) return null;

  return (
    <Properties.Section label='Theme Overrides'>
      <Properties.Stack>
        {[...themeGroups.values()].map((collection) => {
          const collectionModes = collection.themeIds
            .map((id) => themes.get(id))
            .filter((t): t is Theme => t !== undefined);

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
                  className='flex-1 text-label bg-[var(--panel-input-bg)] text-[var(--foreground)] rounded px-1.5 py-1 border border-[var(--panel-separator)] outline-none'
                >
                  <option value=''>Inherit</option>
                  {collectionModes.map((theme) => (
                    <option key={theme.id} value={theme.id}>
                      {theme.name}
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
