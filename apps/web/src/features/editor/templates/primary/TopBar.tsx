import { Glass } from '@repo/ui-kit/containers/Glass';

/** Filled AI sparkle — same 4-point star as the toolbar's outline sparkle, but
 *  solid (the top bar wants a flat pink mark, not the stroked toggle icon). */
function SparkleFilledIcon() {
  return (
    <svg width={32} height={32} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M12 1 C12 9 13.5 10.5 23 12 C13.5 13.5 12 15 12 23 C12 15 10.5 13.5 1 12 C10.5 10.5 12 9 12 1 Z" />
    </svg>
  );
}

/** Top bar — a glass card with a filled pink sparkle on the left and an
 *  overflow (•••) affordance on the right. No text. Placeholder visuals only;
 *  no actions wired yet. */
export function PrimaryTopBar() {
  return (
    <Glass>
      <div className="flex h-[72px] w-[430px] items-center justify-between rounded-[24px] px-6 text-ai">
        <SparkleFilledIcon />
        <div className="flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-current" />
          <span className="h-1.5 w-1.5 rounded-full bg-current" />
          <span className="h-1.5 w-1.5 rounded-full bg-current" />
        </div>
      </div>
    </Glass>
  );
}
