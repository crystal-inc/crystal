import { CrystalMark } from '@/features/editor/ui/ai/CrystalMark';

/** Decorative first-use mark layered over a newly-created empty page. */
export function EmptyCanvasIntro() {
  return (
    <div
      aria-hidden='true'
      data-empty-canvas-intro=''
      className='pointer-events-none absolute inset-0 z-10 flex items-center justify-center'
    >
      <CrystalMark
        solid
        className='h-auto w-[clamp(160px,31vw,250px)] text-[#F2F3F5]'
        style={{
          filter:
            'drop-shadow(-1px -1px 1.5px rgba(255,255,255,0.92)) drop-shadow(1.5px 2px 2.5px rgba(31,36,48,0.055))',
        }}
      />
    </div>
  );
}
