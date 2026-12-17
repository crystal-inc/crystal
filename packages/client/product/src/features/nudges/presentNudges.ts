import { notify, type ToastHandle } from '@repo/ui-kit/feedback/notify';
import { appShellStorage } from '@/shared/app-shell/storage/appShellStorage';
import { whenAppNoticesFree } from '@/shared/app-notices/appNoticeHold';
import {
  readUsageMilestones,
  subscribeUsageMilestones,
} from '@/shared/usage-milestones/usageMilestones';
import type { NudgeDefinition, NudgeState } from './nudge.types';
import {
  afterActed,
  afterClosed,
  afterShown,
  NUDGE_INITIAL,
  nudgeDue,
  nudgeMessage,
} from './nudgeSchedule';

const RECHECK_MS = 60_000;
const key = (id: string) => `nudge:${id}`;

export function readNudgeState(id: string): NudgeState {
  return {
    ...NUDGE_INITIAL,
    ...appShellStorage.get<Partial<NudgeState>>(key(id), NUDGE_INITIAL),
  };
}

function writeNudgeState(id: string, state: NudgeState): void {
  appShellStorage.set(key(id), state);
}

/**
 * Shows each nudge whenever it falls due, one at a time, in the order given, as the same
 * sticky app toast the update notice uses; waits while app notices are held. Returns the teardown.
 */
export function presentNudges(
  nudges: readonly NudgeDefinition[],
  deps: { now: () => number },
): () => void {
  let active = true;
  let notice: ToastHandle | undefined;
  // Undoes the open toast's show when the app takes it down before the reader answers it.
  let withdraw: (() => void) | undefined;
  let cancelWait: (() => void) | null = null;
  const due = () => {
    const context = { usage: readUsageMilestones(), now: deps.now() };
    return nudges.find((nudge) =>
      nudgeDue(nudge, readNudgeState(nudge.id), context),
    );
  };
  const check = () => {
    if (!active || notice || cancelWait || !due()) return;
    let shownAlready = false;
    const cancel = whenAppNoticesFree(() => {
      shownAlready = true;
      cancelWait = null;
      show();
    });
    // A free moment shows it at once; only a held one leaves a wait to cancel.
    if (!shownAlready) cancelWait = cancel;
  };
  const show = () => {
    const nudge = active ? due() : undefined;
    if (!nudge) return;
    const before = readNudgeState(nudge.id);
    const shown = afterShown(before);
    writeNudgeState(nudge.id, shown);
    let acted = false;
    withdraw = () => {
      if (!acted) writeNudgeState(nudge.id, before);
    };
    notice = notify(nudgeMessage(nudge, shown.shown), {
      durationMs: 0,
      placement: 'app',
      dismissible: true,
      ...(nudge.title ? { title: nudge.title } : {}),
      ...(nudge.medal ? { medal: nudge.medal } : {}),
      button: {
        text: nudge.action.text,
        ...(nudge.action.icon
          ? { icon: nudge.action.icon, iconWithText: true }
          : {}),
        variant: nudge.action.variant ?? 'primary',
        action: () => {
          acted = true;
          writeNudgeState(nudge.id, afterActed(readNudgeState(nudge.id)));
          nudge.action.run();
        },
      },
      onDismiss: () => {
        notice = undefined;
        withdraw = undefined;
        // Signing out tears the toast down too; only the reader's close schedules a reminder.
        if (!active) return;
        if (!acted)
          writeNudgeState(
            nudge.id,
            afterClosed(nudge, readNudgeState(nudge.id), deps.now()),
          );
        check();
      },
    });
  };
  const unsubscribe = subscribeUsageMilestones(check);
  const timer = window.setInterval(check, RECHECK_MS);
  check();
  return () => {
    active = false;
    unsubscribe();
    window.clearInterval(timer);
    cancelWait?.();
    withdraw?.();
    notice?.dismiss();
  };
}
