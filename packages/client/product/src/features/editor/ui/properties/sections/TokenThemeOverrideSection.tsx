import { useTokenThemeOverrides } from '@/features/tokens/shared/hooks';
import { Properties } from '../index';
import type { TokenTheme } from '@repo/engine/tokens';

interface TokenThemeOverrideSectionProps {
  nodeId: string;
}

export function TokenThemeOverrideSection({ nodeId }: TokenThemeOverrideSectionProps) {
  const { overrides, themeGroups, themes, setOverride } =
    useTokenThemeOverrides(nodeId);

  if (themeGroups.size === 0) return null;

  return (
    <Properties.Section label='Theme Overrides'>
      <Properties.Stack>
        {[...themeGroups.values()].map((collection) => {
          const collectionModes = collection.themeIds
            .map((id) => themes.get(id))
            .filter((t): t is TokenTheme => t !== undefined);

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
                  {collectionModes.map((tokenTheme) => (
                    <option key={tokenTheme.id} value={tokenTheme.id}>
                      {tokenTheme.name}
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
