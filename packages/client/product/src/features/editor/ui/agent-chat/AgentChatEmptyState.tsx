import { ArrowRight } from '@repo/ui-kit/icons';

const STARTERS = [
  { label: 'Design a screen', prompt: 'Design a screen for ' },
  { label: 'Refine a selection', prompt: 'Refine the selected layers: ' },
  {
    label: 'Explore variations',
    prompt: 'Create three design variations for ',
  },
] as const;

/** Starting points fill the draft so the designer can make the brief their own. */
export function AgentChatEmptyState({
  onChoose,
}: {
  onChoose(prompt: string): void;
}) {
  return (
    <section className='mx-auto flex w-full max-w-sm flex-col gap-5 px-5 py-8'>
      <div className='flex flex-col gap-2'>
        <h2 className='text-title font-medium text-foreground'>
          Create with AI
        </h2>
        <p className='text-label leading-5 text-foreground-subtle'>
          Describe a screen, refine selected layers, or attach a reference. You
          can keep editing while the agent works.
        </p>
      </div>
      <div className='flex flex-col gap-1'>
        {STARTERS.map(({ label, prompt }) => (
          <button
            key={label}
            type='button'
            onClick={() => onChoose(prompt)}
            className='flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--panel-separator)] px-3 py-2.5 text-left text-label text-foreground hover:bg-app-control-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground'
          >
            {label}
            <ArrowRight
              aria-hidden='true'
              size={14}
              className='text-foreground-subtle'
            />
          </button>
        ))}
      </div>
    </section>
  );
}
