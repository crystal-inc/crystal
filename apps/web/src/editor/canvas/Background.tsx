import { useThemeStore } from '@/store/theme';

const DOT_SPACING = 24;
const DOT_RADIUS = 1;

const Background = () => {
  const { pattern, color } = useThemeStore((s) => s.background);

  const dotStyle =
    pattern === 'dotted'
      ? {
          backgroundImage: `radial-gradient(var(--canvas-dot) ${DOT_RADIUS}px, transparent ${DOT_RADIUS}px)`,
          backgroundSize: `${DOT_SPACING}px ${DOT_SPACING}px`,
        }
      : undefined;

  return (
    <div
      className='absolute inset-0 bg-canvas-bg'
      style={{
        ...(color && { backgroundColor: color }),
        ...dotStyle,
      }}
    />
  );
};

export default Background;
