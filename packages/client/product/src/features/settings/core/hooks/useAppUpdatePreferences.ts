import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  getClientHost,
  type AppUpdateChannel,
  type AppUpdatePreferences,
} from '@/platform';

export function useAppUpdatePreferences() {
  const updates = getClientHost().appUpdates;
  const [preferences, setPreferences] = useState<AppUpdatePreferences | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useMountEffect(() => {
    if (!updates) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    updates
      .subscribePreferences((value) => {
        if (active) setPreferences(value);
      })
      .then(
        (stop) => {
          if (active) unsubscribe = stop;
          else stop();
        },
        () => {
          if (active)
            setError(
              'Couldn’t load update settings. Reopen Settings to try again.',
            );
        },
      );
    return () => {
      active = false;
      unsubscribe?.();
    };
  });

  async function setChannel(channel: AppUpdateChannel) {
    if (!updates || saving || channel === preferences?.channel) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await updates.setChannel(channel);
      // A compatibility check may already have published a newer state for this choice.
      setPreferences((current) =>
        current?.channel === channel ? current : saved,
      );
    } catch {
      setError('Couldn’t change the update channel. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return { preferences, saving, error, setChannel };
}
