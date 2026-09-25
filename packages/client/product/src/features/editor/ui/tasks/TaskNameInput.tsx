import { useDeferredAutoFocus, useDraftEditor } from '@repo/ui-kit/hooks';

/** Inline rename for a task row — same draft/commit/cancel contract as the
 *  page tab's rename, so both lists behave identically under Enter / Escape /
 *  blur. */
export function TaskNameInput({
  title,
  onRename,
  onFinish,
  className,
}: {
  title: string;
  onRename: (next: string) => void;
  onFinish: () => void;
  className?: string;
}) {
  const { bindings } = useDraftEditor<string>({
    external: title,
    onCommit: onRename,
  });
  const focusRef = useDeferredAutoFocus<HTMLInputElement>();

  return (
    <div className='h-7 w-full'>
      <input
        ref={focusRef}
        type='text'
        aria-label='Task name'
        {...bindings}
        onBlur={() => {
          bindings.onBlur();
          onFinish();
        }}
        className={`h-full w-full rounded-[12px] bg-app-control-hover px-2 text-foreground outline-none ${className ?? 'text-section-label font-normal'}`}
      />
    </div>
  );
}
