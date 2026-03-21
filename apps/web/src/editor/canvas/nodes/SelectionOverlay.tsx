import { Group, Rect } from 'react-konva';
import { useSelectionStore } from '@/store/selection';
import { useSceneStore } from '@/store/scene';
import { getWorldTransform } from '@/utils/worldTransform';
import { useThemeColor } from '@/hooks/useThemeColor';

const HANDLE_SIZE = 8;

const SelectionOverlay = () => {
  const selectedIds = useSelectionStore((state) => state.selectedIds);
  const nodes = useSceneStore((state) => state.nodes);

  const themeColor = useThemeColor();
  const selectionColor = themeColor('--primary');

  if (selectedIds.size === 0) return null;

  return (
    <>
      {Array.from(selectedIds).map((id) => {
        const node = nodes.get(id);
        if (!node) return null;

        const world = getWorldTransform(nodes, id);
        const { width, height } = node;
        const halfHandle = HANDLE_SIZE / 2;

        const handles = [
          { x: -halfHandle, y: -halfHandle },
          { x: width / 2 - halfHandle, y: -halfHandle },
          { x: width - halfHandle, y: -halfHandle },
          { x: width - halfHandle, y: height / 2 - halfHandle },
          { x: width - halfHandle, y: height - halfHandle },
          { x: width / 2 - halfHandle, y: height - halfHandle },
          { x: -halfHandle, y: height - halfHandle },
          { x: -halfHandle, y: height / 2 - halfHandle },
        ];

        return (
          <Group key={id} x={world.x} y={world.y} rotation={world.rotation}>
            <Rect
              width={width}
              height={height}
              stroke={selectionColor}
              strokeWidth={1.5}
              listening={false}
            />
            {handles.map((pos, i) => (
              <Rect
                key={i}
                x={pos.x}
                y={pos.y}
                width={HANDLE_SIZE}
                height={HANDLE_SIZE}
                fill={themeColor('--primary-foreground')}
                stroke={selectionColor}
                strokeWidth={1.5}
                cornerRadius={1}
              />
            ))}
          </Group>
        );
      })}
    </>
  );
};

export default SelectionOverlay;
