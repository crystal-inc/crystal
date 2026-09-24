import { CrystalMark } from '@/shared/components/CrystalMark';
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
        style={{
          color: theme === 'dark' ? '#414141' : '#F2F3F5',
          filter:
            theme === 'dark'
              ? 'drop-shadow(1px 2px 2px rgba(0,0,0,0.24))'
              : 'drop-shadow(-1px -1px 1.5px rgba(255,255,255,0.92)) drop-shadow(1.5px 2px 2.5px rgba(31,36,48,0.055))',
        }}
      />
    </div>
  );
}
