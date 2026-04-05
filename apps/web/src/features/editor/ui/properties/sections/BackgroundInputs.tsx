import { Grid3X3, Square } from 'lucide-react';
import { useTheme } from '@/features/editor/core/hooks';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { ColorPicker } from '@repo/ui-kit/inputs/ColorPicker';
import { Properties } from '../index';

const LIGHT_COLORS = ['#ffffff', '#f8f9fb', '#f0f1f5', '#e8e9ee', '#dfe0e6'];
const DARK_COLORS = ['#0a0a0f', '#0f0f14', '#161620', '#1e1e2a', '#282838'];

export function BackgroundInputs() {
  const { theme, background, setBackgroundPattern, setBackgroundColor } =
    useTheme();

  const colors = theme === 'light' ? LIGHT_COLORS : DARK_COLORS;

  return (
    <div className='flex flex-col gap-5 px-6'>
      <Properties.Row label='Pattern'>
        <div
          className='flex rounded-full p-0.5 gap-0.5'
          style={{
            background: 'var(--panel-input-bg)',
            border: '0.5px solid rgba(0,0,0,0.03)',
          }}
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
      </Properties.Row>

      <Properties.Row label='Color'>
        <ColorPicker
          colors={colors}
          value={background.color}
          onChange={setBackgroundColor}
        />
      </Properties.Row>
    </div>
  );
}
