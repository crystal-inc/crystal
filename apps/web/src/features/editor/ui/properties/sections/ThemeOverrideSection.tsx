import { useThemeOverrides } from '@/features/variables/shared/hooks';
import { Properties } from '../index';
import type { VariableTheme } from '@repo/engine/variables';

interface ThemeOverrideSectionProps {
  nodeId: string;
}

export function ThemeOverrideSection({ nodeId }: ThemeOverrideSectionProps) {
  const { overrides, themeGroups, themes, setOverride } = useThemeOverrides(nodeId);

  if (themeGroups.size === 0) return null;

  return (
    <Properties.Section label="Theme Overrides">
      <div className="flex flex-col gap-1 px-3 pb-2">
        {[...themeGroups.values()].map((group) => {
          const groupThemes = group.themeIds
            .map((id) => themes.get(id))
            .filter((t): t is VariableTheme => t !== undefined);

          return (
            <div key={group.id} className="flex items-center gap-2">
              <span className="text-[11px] text-[var(--foreground-muted)] w-20 shrink-0 truncate">
                {group.name}
              </span>
              <select
                value={overrides[group.id] ?? ''}
                onChange={(e) => setOverride(group.id, e.target.value || null)}
                className="flex-1 text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] rounded px-1.5 py-1 border border-[var(--panel-separator)] outline-none"
              >
                <option value="">Inherit</option>
                {groupThemes.map((theme) => (
                  <option key={theme.id} value={theme.id}>
                    {theme.name}
                  </option>
                ))}
              </select>
            </div>
          );
        })}
      </div>
    </Properties.Section>
  );
}
