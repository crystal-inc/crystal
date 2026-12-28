import { ShadedCrystalMark } from './CrystalMark';

/**
 * What a screen before the product opens on (signing in, the onboarding): the mark in
 * the brand's shade and the title under it, with one line of help. What follows stands 36px below, so
 * the title has the same air over it, up to the mark, as under it.
 */
export function StartScreenHeader({
  title,
  description,
}: {
  readonly title: string;
  readonly description?: string;
}) {
  return (
    <header className='flex w-full flex-col items-center gap-8 text-center'>
      <ShadedCrystalMark className='size-14' />
      <div className='flex w-full flex-col items-center gap-1'>
        <h1 className='text-[26px] leading-9 font-medium tracking-[-0.5px] text-balance text-[var(--editor-list-text)]'>
          {title}
        </h1>
        {description ? (
          <p className='text-[13px] leading-5 text-pretty text-app-label-muted'>
            {description}
          </p>
        ) : null}
      </div>
    </header>
  );
}
