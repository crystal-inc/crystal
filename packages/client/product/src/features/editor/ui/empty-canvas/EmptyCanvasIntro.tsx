import {
  CrystalMark,
  embossedMarkStyle,
} from '@/shared/components/CrystalMark';
import { useTheme } from '@/features/editor/core/hooks/useTheme';

/**
 * Decorative first-use mark of a newly-created empty page, centred over the visible canvas at a
 * fixed screen size. It shows only while the page holds nothing, so nothing on the canvas is under it.
 */
export function EmptyCanvasIntro() {
  const { theme } = useTheme();
  return (
    <div
      aria-hidden='true'
      data-empty-canvas-intro=''
      className='pointer-events-none absolute inset-0 flex items-center justify-center'
    >
      <CrystalMark
        solid
        className='h-auto w-[clamp(160px,31vw,250px)]'
        style={embossedMarkStyle(theme)}
      />
    </div>
  );
}
