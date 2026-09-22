import './ActivityDot.css';

/** Opaque timeline marker; activity pulses in size without exposing its connector. */
export function ActivityDot({
  active = false,
}: Readonly<{ active?: boolean }>) {
  return (
    <span
      aria-hidden='true'
      data-active={active ? '' : undefined}
      className='activity-dot'
    />
  );
}
