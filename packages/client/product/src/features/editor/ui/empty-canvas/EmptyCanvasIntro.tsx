import {
  CrystalMark,
  embossedMarkStyle,
} from '@/shared/components/CrystalMark';
import { useAppThemeStore } from '@/shared/stores/theme';

/** Decorative first-use mark layered over a newly-created empty page. */
export function EmptyCanvasIntro() {
  const theme = useAppThemeStore((state) => state.theme);
  return (
    <div
      aria-hidden='true'
      data-empty-canvas-intro=''
      className='pointer-events-none absolute inset-0 z-10 flex items-center justify-center'
    >
      <CrystalMark
        solid
        className='h-auto w-[clamp(160px,31vw,250px)]'
        style={embossedMarkStyle(theme)}
      />
    </div>
  );
}
