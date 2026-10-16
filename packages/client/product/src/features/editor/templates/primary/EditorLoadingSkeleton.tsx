import { EditorStatusFrame } from '@/features/editor/ui/status/EditorStatusFrame';

export function EditorLoadingSkeleton({
  onBack,
}: {
  readonly onBack: () => void;
}) {
  return (
    <EditorStatusFrame onBack={onBack} className='bg-app-shell'>
      <div
        role='status'
        aria-label='Loading editor'
        aria-busy='true'
        className='relative min-h-screen w-full overflow-hidden bg-app-shell'
      >
        <span className='sr-only'>Loading editor</span>

        <div
          aria-hidden='true'
          className='absolute inset-0 animate-pulse motion-reduce:animate-none'
        >
          <div
            data-editor-loading-region='titlebar'
            className='absolute inset-x-0 top-0 h-[42px] border-b border-border/50 bg-app-surface'
          >
            <div className='absolute left-6 top-1/2 flex -translate-y-1/2 gap-2'>
              <div className='size-3 rounded-full bg-foreground/10' />
              <div className='size-3 rounded-full bg-foreground/10' />
              <div className='size-3 rounded-full bg-foreground/10' />
            </div>
            <div className='absolute bottom-0 left-1/2 flex h-[36px] w-48 -translate-x-1/2 items-center rounded-t-xl border-x border-t border-border/50 bg-bg px-4'>
              <div className='h-2.5 w-24 rounded-full bg-foreground/10' />
            </div>
            <div className='absolute right-4 top-1/2 h-7 w-20 -translate-y-1/2 rounded-xl bg-foreground/[0.07]' />
          </div>

          <div
            data-editor-loading-region='canvas'
            className='absolute inset-x-[6px] bottom-0 top-[42px] overflow-hidden rounded-t-[12px] bg-bg'
          >
            <div className='absolute left-1/2 top-1/2 h-[42%] min-h-36 w-[46%] min-w-64 -translate-x-1/2 -translate-y-1/2 rounded-lg border border-border/60 bg-app-surface shadow-sm' />
          </div>

          <div
            data-editor-loading-region='toolbar'
            className='absolute bottom-6 left-1/2 flex h-12 -translate-x-1/2 items-center gap-2 rounded-full border border-border/60 bg-app-surface px-2 shadow-lg'
          >
            <div className='size-8 rounded-full bg-foreground/[0.08]' />
            <div className='size-8 rounded-full bg-foreground/[0.08]' />
            <div className='h-6 w-px bg-border/70' />
            <div className='size-8 rounded-full bg-foreground/[0.08]' />
            <div className='size-8 rounded-full bg-foreground/[0.08]' />
            <div className='size-8 rounded-full bg-foreground/[0.08]' />
          </div>

          <div
            data-editor-loading-region='inspector'
            className='absolute right-3 top-[84px] w-[264px] max-w-[calc(100%-24px)] rounded-[12px] border border-border/60 bg-app-surface p-3 shadow-lg'
          >
            <div className='mb-4 flex items-center justify-between'>
              <div className='h-3 w-20 rounded-full bg-foreground/10' />
              <div className='size-6 rounded-lg bg-foreground/[0.07]' />
            </div>
            <div className='space-y-3'>
              <div className='h-9 rounded-lg bg-foreground/[0.06]' />
              <div className='grid grid-cols-2 gap-2'>
                <div className='h-9 rounded-lg bg-foreground/[0.06]' />
                <div className='h-9 rounded-lg bg-foreground/[0.06]' />
              </div>
              <div className='h-px bg-border/60' />
              <div className='h-3 w-16 rounded-full bg-foreground/10' />
              <div className='h-24 rounded-lg bg-foreground/[0.06]' />
            </div>
          </div>
        </div>
      </div>
    </EditorStatusFrame>
  );
}
