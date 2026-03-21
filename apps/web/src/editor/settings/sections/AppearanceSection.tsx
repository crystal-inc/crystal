import { Sun, Moon, Grid3X3, Square } from 'lucide-react';
import { Pill } from '@repo/ui-kit/containers/Pill';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Row } from '@repo/ui-kit/layout/Row';
import { ColorPicker } from '@repo/ui-kit/inputs/ColorPicker';
import { useThemeStore } from '@/store/theme';

const LIGHT_COLORS = ['#ffffff', '#f8f9fb', '#f0f1f5', '#e8e9ee', '#dfe0e6'];
const DARK_COLORS = ['#0a0a0f', '#0f0f14', '#161620', '#1e1e2a', '#282838'];

export default function AppearanceSection() {
  const theme = useThemeStore((s) => s.theme);
  const setTheme = useThemeStore((s) => s.setTheme);
  const background = useThemeStore((s) => s.background);
  const setBackgroundPattern = useThemeStore((s) => s.setBackgroundPattern);
  const setBackgroundColor = useThemeStore((s) => s.setBackgroundColor);

  const colors = theme === 'light' ? LIGHT_COLORS : DARK_COLORS;

  return (
    <div className="flex flex-col gap-3">
      <Row label="Theme">
        <Pill>
          <IconButton
            icon={Sun}
            active={theme === 'light'}
            onClick={() => setTheme('light')}
            title="Light"
            size={16}
          />
          <IconButton
            icon={Moon}
            active={theme === 'dark'}
            onClick={() => setTheme('dark')}
            title="Dark"
            size={16}
          />
        </Pill>
      </Row>

      <Row label="Pattern">
        <Pill>
          <IconButton
            icon={Grid3X3}
            active={background.pattern === 'dotted'}
            onClick={() => setBackgroundPattern('dotted')}
            title="Dotted"
            size={16}
          />
          <IconButton
            icon={Square}
            active={background.pattern === 'plain'}
            onClick={() => setBackgroundPattern('plain')}
            title="Plain"
            size={16}
          />
        </Pill>
      </Row>

      <Row label="Color">
        <ColorPicker
          colors={colors}
          value={background.color}
          onChange={setBackgroundColor}
        />
      </Row>
    </div>
  );
}
