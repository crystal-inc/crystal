import { useState, useSyncExternalStore } from 'react';
import { Sun, Moon, Grid3X3, Square } from 'lucide-react';
import { hexToRgba, rgbaToHex, type Paint } from '@repo/paint';
import { useTheme } from '@/features/editor/core/hooks';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { ColorSwatch, ColorPickerPopover } from '@repo/ui-kit/color';
import { Properties } from '../index';

export function BackgroundInputs() {
  const { theme, toggleTheme } = useTheme();
  const doc = useWorkspaceDoc();
  const canvasBg = useSyncExternalStore(
    (cb) => doc.subscribeCanvasBackground(cb),
    () => doc.getCanvasBackground(),
  );
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);

  const paint: Paint = { type: 'solid', color: hexToRgba(canvasBg.color) };

  function setCanvasBackground(partial: Parameters<typeof doc.setCanvasBackground>[0]) {
    doc.atomic('Canvas background', () => doc.setCanvasBackground(partial)).catch((e) =>
      console.error('Canvas background update failed:', e),
    );
  }

  function handleColorChange(newPaint: Paint) {
    if (newPaint.type === 'solid') {
      setCanvasBackground({ color: rgbaToHex(newPaint.color) });
    }
  }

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
            active={canvasBg.pattern === 'dots'}
            onClick={() => setCanvasBackground({ pattern: 'dots' })}
            title='Dotted'
            size={14}
          />
          <IconButton
            icon={Square}
            active={canvasBg.pattern === 'plain'}
            onClick={() => setCanvasBackground({ pattern: 'plain' })}
            title='Plain'
            size={14}
          />
        </div>
      </Properties.Row>

      <Properties.Row label='Color'>
        <ColorSwatch
          paint={paint}
          size={18}
          onClick={(e) => setAnchorRect((e.currentTarget as HTMLElement).getBoundingClientRect())}
        />
        {anchorRect && (
          <ColorPickerPopover
            paint={paint}
            opacity={1}
            onChange={handleColorChange}
            onClose={() => setAnchorRect(null)}
            anchorRect={anchorRect}
          />
        )}
      </Properties.Row>
    </div>
  );
}
