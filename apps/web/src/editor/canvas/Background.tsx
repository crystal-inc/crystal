import { Layer, Shape } from 'react-konva';
import type Konva from 'konva';
import { useViewportStore } from '@/store/viewport';
import { useThemeStore } from '@/store/theme';
import { DOT_SPACING, DOT_RADIUS } from '@/constants/canvas';

function getCanvasColors() {
  const style = getComputedStyle(document.documentElement);
  return {
    dot: style.getPropertyValue('--canvas-dot').trim(),
    bg: style.getPropertyValue('--canvas-bg').trim(),
  };
}

const Background = () => {
  const { x, y, scale } = useViewportStore();
  const { pattern, color } = useThemeStore((s) => s.background);

  useThemeStore((s) => s.theme);

  const sceneFunc = (ctx: Konva.Context, shape: Konva.Shape) => {
    const stage = shape.getStage();
    if (!stage) return;

    const width = stage.width();
    const height = stage.height();
    const colors = getCanvasColors();

    // Fill background
    ctx.fillStyle = color || colors.bg;
    ctx.fillRect(0, 0, width, height);

    if (pattern !== 'dotted') return;

    // Calculate visible grid range in world space
    const spacing = DOT_SPACING * scale;
    const offsetX = x % spacing;
    const offsetY = y % spacing;

    ctx.fillStyle = colors.dot;

    for (let px = offsetX; px < width; px += spacing) {
      for (let py = offsetY; py < height; py += spacing) {
        ctx.beginPath();
        ctx.arc(px, py, DOT_RADIUS, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  };

  return (
    <Layer listening={false}>
      <Shape sceneFunc={sceneFunc} />
    </Layer>
  );
};

export default Background;
