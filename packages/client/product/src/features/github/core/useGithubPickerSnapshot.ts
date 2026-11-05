import { useSyncExternalStore } from 'react';
import type { GithubRepositoryPicker } from './githubRepositoryPicker';

export function useGithubPickerSnapshot(picker: GithubRepositoryPicker) {
  return useSyncExternalStore(
    picker.subscribe,
    picker.getSnapshot,
    picker.getSnapshot,
  );
}
