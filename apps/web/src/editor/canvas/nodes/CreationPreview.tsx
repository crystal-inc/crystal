import { Rect, Ellipse, Line, Arrow } from 'react-konva';
import type { CreationPreviewState } from '../hooks/useElementCreation';
import { useThemeColor } from '@/hooks/useThemeColor';

interface CreationPreviewProps {
  preview: CreationPreviewState;
}

const PREVIEW_OPACITY = 0.5;

const CreationPreview = ({ preview }: CreationPreviewProps) => {
  const themeColor = useThemeColor();
  const primaryColor = themeColor('--primary');

  if (preview.mode === 'drag') {
    if (preview.nodeType === 'frame') {
      return (
        <Rect
          x={preview.x}
          y={preview.y}
          width={preview.width}
          height={preview.height}
          stroke={primaryColor}
          strokeWidth={1}
          dash={[6, 3]}
          listening={false}
        />
      );
    }

    if (preview.nodeType === 'rect') {
      return (
        <Rect
          x={preview.x}
          y={preview.y}
          width={preview.width}
          height={preview.height}
          fill="#D9D9D9"
          opacity={PREVIEW_OPACITY}
          listening={false}
        />
      );
    }

    if (preview.nodeType === 'ellipse') {
      return (
        <Ellipse
          x={preview.x + preview.width / 2}
          y={preview.y + preview.height / 2}
          radiusX={preview.width / 2}
          radiusY={preview.height / 2}
          fill="#D9D9D9"
          opacity={PREVIEW_OPACITY}
          listening={false}
        />
      );
    }
  }

  if (preview.mode === 'point-to-point') {
    const points = [0, 0, preview.endX - preview.x, preview.endY - preview.y];

    if (preview.nodeType === 'line') {
      return (
        <Line
          x={preview.x}
          y={preview.y}
          points={points}
          stroke="#000000"
          strokeWidth={1}
          opacity={PREVIEW_OPACITY}
          listening={false}
        />
      );
    }

    if (preview.nodeType === 'arrow') {
      return (
        <Arrow
          x={preview.x}
          y={preview.y}
          points={points}
          stroke="#000000"
          strokeWidth={1}
          fill="#000000"
          pointerLength={10}
          pointerWidth={10}
          opacity={PREVIEW_OPACITY}
          listening={false}
        />
      );
    }
  }

  return null;
};

export default CreationPreview;
