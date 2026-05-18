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

  async function setCanvasBackground(partial: Parameters<typeof doc.setCanvasBackground>[0]) {
    await doc.atomic('Canvas background', () => doc.setCanvasBackground(partial));
  }

  async function handleColorChange(newPaint: Paint) {
    if (newPaint.type === 'solid') {
      await setCanvasBackground({ color: rgbaToHex(newPaint.color) });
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
            onClick={() => setCanvasBackground({ pattern: 'dots' }).catch(() => {})}
            title='Dotted'
            size={14}
          />
          <IconButton
            icon={Square}
            active={canvasBg.pattern === 'plain'}
            onClick={() => setCanvasBackground({ pattern: 'plain' }).catch(() => {})}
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
            onChange={(p) => handleColorChange(p).catch(() => {})}
            onClose={() => setAnchorRect(null)}
            anchorRect={anchorRect}
          />
        )}
      </Properties.Row>
    </div>
  );
}
