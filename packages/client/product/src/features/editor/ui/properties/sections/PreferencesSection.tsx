import { Sun, Moon, Type } from '@repo/ui-kit/icons';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import { useTheme } from '@/features/editor/core/hooks';
import { useBaseFontSize } from '@/features/editor/core/tokens';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { CanvasAccessibilityPreference } from './CanvasAccessibilityPreference';
import { CanvasAutocompletePreference } from './CanvasAutocompletePreference';

/** Empty-state right-panel section: editor-level prefs. Theme is per-user
 *  (NOT per-doc), exposed for quick access. Base font size IS per-doc — it
 *  resolves `rem` units inside token values. Uses the same
 *  SegmentedControl + PropertyInput vocabulary as Auto Layout selectors. */
export function PreferencesSection() {
  const { theme, setTheme } = useTheme();
  const [baseFontSize, setBaseFontSize] = useBaseFontSize();

  return (
    <Properties.Section label='Preferences' defaultOpen={false}>
      <Properties.Stack gap='2'>
        <Properties.Field>
          <SegmentedControl<'light' | 'dark'>
            value={theme}
            onChange={setTheme}
            options={[
              { value: 'light', tooltip: 'Light', content: <Sun size={14} /> },
              { value: 'dark', tooltip: 'Dark', content: <Moon size={14} /> },
            ]}
          />
        </Properties.Field>

        <Properties.Field>
          <PropertyInput
            label={<Type size={12} />}
            ariaLabel='Base font size'
            value={baseFontSize}
            onChange={(v) => {
              if (Number.isFinite(v) && v > 0) setBaseFontSize(v);
            }}
            suffix='px'
            min={1}
            max={100}
          />
        </Properties.Field>

        <Properties.Field>
          <CanvasAccessibilityPreference />
        </Properties.Field>

        <Properties.Field>
          <CanvasAutocompletePreference />
        </Properties.Field>
      </Properties.Stack>
    </Properties.Section>
  );
}
