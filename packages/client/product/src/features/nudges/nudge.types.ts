import type { IconComponent } from '@repo/ui-kit/icons';
import type { UsageMilestones } from '@/shared/usage-milestones/usageMilestones';

/**
 * One nudge: a sticky app toast that appears when `ready` first holds, comes back after each
 * close following `reminders`, and ends for good once its action runs or its shows run out.
 */
export interface NudgeDefinition {
  /** Stable: its schedule is stored under it on the device. */
  readonly id: string;
  /** When it may first appear. Later shows follow `reminders` alone. */
  ready(context: NudgeContext): boolean;
  /** The wait after each close, in ms; one more show per entry, so shows = entries + 1. */
  readonly reminders: readonly number[];
  /** A bold line above every show's message. */
  readonly title?: string;
  /** What each show says, first to last; the last one repeats if there are fewer. */
  readonly messages: readonly string[];
  /** The mark rising out of the card's top edge. */
  readonly medal?: IconComponent;
  readonly action: {
    readonly text: string;
    /** Shown beside `text`. */
    readonly icon?: IconComponent;
    /** `highlight` for a warm, filled button; the app's primary button otherwise. */
    readonly variant?: 'primary' | 'highlight';
    /** Runs on click; the nudge then ends for good. */
    run(): void;
  };
}

export interface NudgeContext {
  readonly usage: UsageMilestones;
  readonly now: number;
}

/** Where a nudge stands on this device. `shown` counts every time it appeared. */
export interface NudgeState {
  readonly shown: number;
  /** Its action ran: it never shows again. */
  readonly done: boolean;
  /** When a closed nudge may come back; `null` while none is scheduled. */
  readonly nextAt: number | null;
}
