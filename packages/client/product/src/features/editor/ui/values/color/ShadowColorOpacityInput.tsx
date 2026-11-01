import { rgbaToHex8, type RGBA } from '@repo/paint';
import type { BindingTarget } from '@repo/engine/tokens';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { ColorInput } from '../../properties/inputs/ColorInput';
import { useValueSource } from '@/features/editor/core/values/hooks';
import { useWorkspaceOperation } from '@/features/editor/core/hooks/useWorkspaceOperation';
import { setColorModifier } from '@/features/editor/core/operations/values';
import { ColorOpacityRow } from './ColorOpacityRow';
import { OpacitySourceInput } from './OpacitySourceInput';

export function ShadowColorOpacityInput({
  nodeId,
  target,
  color,
  label,
  onColorChange,
}: {
  readonly nodeId: string;
  readonly target: BindingTarget;
  readonly color: RGBA;
  readonly label: string;
  readonly onColorChange: (color: RGBA) => void;
}) {
  const entry = useValueSource(nodeId, target);
  const setModifier = useWorkspaceOperation(setColorModifier);
  return (
    <ColorOpacityRow
      color={
        <InputRow className='min-w-0 flex-1 gap-0'>
          <ColorInput
            paint={{ type: 'solid', color }}
            opacity={1}
            onPaintChange={(paint) => {
              if (paint.type === 'solid') onColorChange(paint.color);
            }}
            nodeId={nodeId}
            target={target}
            ariaLabel={`${label} color`}
          />
        </InputRow>
      }
      opacity={
        <OpacitySourceInput
          label={`${label} opacity`}
          opacity={color.a}
          source={
            entry?.modifier?.type === 'alpha' ? entry.modifier.value : undefined
          }
          onChange={(source) => {
            void setModifier({
              nodeId,
              target,
              baseSource: rgbaToHex8(color),
              modifier:
                source === undefined
                  ? null
                  : { type: 'alpha', value: source, space: 'srgb' },
            });
          }}
        />
      }
    />
  );
}
