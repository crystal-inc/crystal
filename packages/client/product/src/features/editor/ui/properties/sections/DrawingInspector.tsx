import { strokeScalarWidth } from '@repo/paint';
import { Pen, Pencil, StrokeWidthIcon } from '@repo/ui-kit/icons';
import { useDrawingStroke } from '@/features/editor/core/hooks/useDrawingStroke';
import {
  ColorOpacityRow,
  ROW_OPACITY_INPUT,
} from '../../values/color/ColorOpacityRow';
import { InspectorHeader } from '../components/InspectorHeader';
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
    <>
      <InspectorHeader icon={<Icon size={14} />}>
        {tool === 'pen' ? 'Pen' : 'Pencil'}
      </InspectorHeader>
      <Properties.Section label='Stroke'>
        <Properties.Stack>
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
                {...ROW_OPACITY_INPUT}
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
    </>
  );
}
