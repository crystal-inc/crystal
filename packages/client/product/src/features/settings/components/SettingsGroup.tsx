import { useId, type ReactNode } from 'react';
import { WORK_SURFACE_CORNER_RADIUS } from '@/shared/app-shell/metrics';

/**
 * One block of a settings page: a heading, an optional line under it, then the card of rows it names.
 */
export function SettingsSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className='flex flex-col gap-3'>
      <div className='flex flex-col gap-1 px-0.5'>
        <h2
          id={headingId}
          className='text-[16px] font-semibold leading-6 text-[var(--dashboard-text-secondary)]'
        >
          {title}
        </h2>
        {description ? (
          <p className='text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
            {description}
          </p>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/**
 * A part of a section that holds its own card under a small heading, so one section can name
 * two kinds of the same thing.
 */
export function SettingsSubsection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className='flex flex-col gap-3'>
      <h3
        id={headingId}
        className='px-0.5 text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'
      >
        {title}
      </h3>
      {children}
    </section>
  );
}

/**
 * The card a section's rows sit on, with the edge and corners of every card. On a canvas
 * (`onCanvas`) the card's paint is an element of its own beside the rows, so the canvas can scale
 * it without a transform above a list that scrolls inside the card (`shared/pan-zoom/canvasSheet`).
 */
export function SettingsGroup({
  onCanvas = false,
  children,
}: {
  onCanvas?: boolean;
  children: ReactNode;
}) {
  if (onCanvas)
    return (
      <div className='relative isolate flex flex-col px-5 py-1'>
        <div
          aria-hidden='true'
          className='absolute inset-0 -z-10 bg-[var(--dashboard-surface)] [box-shadow:var(--app-card-shadow)]'
          style={{ borderRadius: WORK_SURFACE_CORNER_RADIUS }}
        />
        {children}
      </div>
    );
  return (
    <div
      className='flex flex-col bg-[var(--dashboard-surface)] px-5 py-1 [box-shadow:var(--app-card-shadow)]'
      style={{ borderRadius: WORK_SURFACE_CORNER_RADIUS }}
    >
      {children}
    </div>
  );
}

/** A setting: its label and line on the left, its controls on the right, a hairline between rows. */
export function SettingsRow({
  label,
  description,
  children,
}: {
  label: ReactNode;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className='flex flex-col gap-4 border-b border-[var(--dashboard-border-subtle)] py-4 last:border-b-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6'>
      <div className='flex min-w-0 flex-col gap-0.5'>
        <div className='text-[13px] font-medium leading-5 text-[var(--dashboard-text)]'>
          {label}
        </div>
        {description ? (
          <p className='text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
            {description}
          </p>
        ) : null}
      </div>
      <div className='flex min-w-0 max-w-full flex-wrap items-center gap-3 sm:justify-end'>
        {children}
      </div>
    </div>
  );
}
