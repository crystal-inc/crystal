import { Grid3X3, Square } from 'lucide-react';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Row } from '@repo/ui-kit/layout/Row';
import { ColorPicker } from '@repo/ui-kit/inputs/ColorPicker';
import { useThemeStore } from '@/shared/stores/theme';

// TODO: Move to CSS variables (--canvas-bg-1 through --canvas-bg-5) to follow theme token convention
const LIGHT_COLORS = ['#ffffff', '#f8f9fb', '#f0f1f5', '#e8e9ee', '#dfe0e6'];
const DARK_COLORS = ['#0a0a0f', '#0f0f14', '#161620', '#1e1e2a', '#282838'];

export default function BackgroundSection() {
  const theme = useThemeStore((s) => s.theme);
  const background = useThemeStore((s) => s.background);
  const setBackgroundPattern = useThemeStore((s) => s.setBackgroundPattern);
  const setBackgroundColor = useThemeStore((s) => s.setBackgroundColor);

  const colors = theme === 'light' ? LIGHT_COLORS : DARK_COLORS;

  return (
    <div className='flex flex-col gap-5 pt-4'>
      <Row label='Pattern'>
        <div
          className='flex rounded-full p-0.5 gap-0.5'
          style={{ background: 'var(--panel-input-bg)' }}
        >
          <IconButton
            icon={Grid3X3}
            active={background.pattern === 'dotted'}
            onClick={() => setBackgroundPattern('dotted')}
            title='Dotted'
            size={14}
          />
          <IconButton
            icon={Square}
            active={background.pattern === 'plain'}
            onClick={() => setBackgroundPattern('plain')}
            title='Plain'
            size={14}
          />
        </div>
      </Row>

      <Row label='Color'>
        <ColorPicker
          colors={colors}
          value={background.color}
          onChange={setBackgroundColor}
        />
      </Row>
    </div>
  );
}
