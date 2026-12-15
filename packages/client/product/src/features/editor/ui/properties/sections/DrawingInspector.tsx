import { strokeScalarWidth } from '@repo/paint';
import { Pen, Pencil, StrokeWidthIcon } from '@repo/ui-kit/icons';
import { useDrawingStroke } from '@/features/editor/core/hooks/useDrawingStroke';
import { ColorOpacityRow } from '../../values/color/ColorOpacityRow';
import { Properties } from '../index';
import { ColorInput, PropertyInput } from '../inputs';

export function DrawingInspector() {
  const {
    tool,
    paint,
    opacity,
    opacityPercent,
    weight,
    setPaint,
    setOpacityPercent,
    setWidth,
  } = useDrawingStroke();
  const Icon = tool === 'pen' ? Pen : Pencil;
  return (
    <Properties.Stack gap='0'>
      <div className='flex h-10 items-center gap-2 border-b border-[var(--panel-separator)] px-3 text-section-label font-medium'>
        <Icon size={16} className='text-foreground-muted' />
        {tool === 'pen' ? 'Pen' : 'Pencil'}
      </div>
      <Properties.Section label='Stroke'>
        <Properties.Stack gap='1.5'>
          <ColorOpacityRow
            color={
              <ColorInput
                paint={paint}
                opacity={opacity}
                ariaLabel='Drawing stroke color'
                rowTooltip='Stroke color'
                swatchAppearance='flat'
                onPaintChange={setPaint}
              />
            }
            opacity={
              <PropertyInput
                value={opacityPercent}
                suffix='%'
                ariaLabel='Drawing stroke opacity'
                labelTooltip='Opacity'
                min={0}
                max={100}
                showUnboundTokenPicker={false}
                className='w-[60px] shrink-0 !gap-0.5 !px-2 [&_.min-w-8]:!min-w-0'
                onChange={setOpacityPercent}
              />
            }
          />
          <PropertyInput
            label={
              <span className='flex items-center gap-1.5'>
                <StrokeWidthIcon />
                Weight
              </span>
            }
            ariaLabel='Drawing stroke width'
            showUnboundTokenPicker={false}
            value={strokeScalarWidth(weight)}
            min={0.01}
            onChange={setWidth}
          />
        </Properties.Stack>
      </Properties.Section>
    </Properties.Stack>
  );
}
