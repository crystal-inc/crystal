import { Sun, Moon } from 'lucide-react';
import { useTheme } from '@/features/editor/core/hooks';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Properties } from '../index';

export function BackgroundInputs() {
  const { theme, toggleTheme } = useTheme();

  return (
    <div className='flex flex-col gap-5 px-6'>
      <Properties.Row label='Theme'>
        <div
          className='flex rounded-full p-0.5 gap-0.5'
          style={{
            background: 'var(--panel-input-bg)',
            border: '0.5px solid rgba(0,0,0,0.03)',
          }}
        >
          <IconButton
            icon={Sun}
            active={theme === 'light'}
            onClick={toggleTheme}
            title='Light'
            size={14}
          />
          <IconButton
            icon={Moon}
            active={theme === 'dark'}
            onClick={toggleTheme}
            title='Dark'
            size={14}
          />
        </div>
      </Properties.Row>
    </div>
  );
}
