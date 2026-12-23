import type { RGBA } from '@repo/paint';
import type { SceneTarget } from '@repo/engine/scene';
import type { PaintEditBinding } from '../../properties/inputs/PaintEditBinding';
import type { BindingTarget } from '@repo/engine/tokens';
import { ColorInput } from '../../properties/inputs/ColorInput';
import { ColorOpacityRow } from './ColorOpacityRow';
import { OpacitySourceInput } from './OpacitySourceInput';

export function ShadowColorOpacityInput({
  nodeId,
  sceneTarget,
  target,
  color,
  label,
  onColorChange,
  opacitySource,
  editBinding,
  onOpacityChange,
}: {
  readonly nodeId: string;
  readonly sceneTarget?: SceneTarget;
  readonly target: BindingTarget;
  readonly color: RGBA;
  readonly label: string;
  readonly onColorChange: (color: RGBA) => void;
  readonly editBinding: PaintEditBinding;
  readonly opacitySource: string | undefined;
  readonly onOpacityChange: (source: string | undefined) => void;
}) {
  return (
    <ColorOpacityRow
      color={
        <ColorInput
          editBinding={editBinding}
          paint={{ type: 'solid', color }}
          opacity={1}
          onPaintChange={(paint) => {
            if (paint.type === 'solid') onColorChange(paint.color);
          }}
          nodeId={nodeId}
          target={target}
          ariaLabel={`${label} color`}
        />
      }
      opacity={
        <OpacitySourceInput
          sceneTarget={sceneTarget}
          label={`${label} opacity`}
          opacity={color.a}
          source={opacitySource}
          onChange={onOpacityChange}
        />
      }
    />
  );
}
