import { useMemo, useSyncExternalStore } from 'react';
import type { ResolvedSceneTarget } from '@repo/engine/scene';
import {
  createPropertyPanelSelection,
  type OwnedPropertyPanelSelection,
} from '../propertyPanelRegistry';

/** Canonical subscription ownership; derived answers live only in the model's
 * shared cache scope. Borrowed style models keep their main owner's lifetime. */
class PropertyPanelSelectionOwner {
  private model: OwnedPropertyPanelSelection;
  private readonly borrowed: OwnedPropertyPanelSelection | undefined;
  private readonly targets: readonly ResolvedSceneTarget[];
  constructor(
    targets: readonly ResolvedSceneTarget[],
    shared?: OwnedPropertyPanelSelection,
  ) {
    this.targets = targets;
    this.borrowed = shared?.targets === targets ? shared : undefined;
    this.model =
      this.borrowed ?? createPropertyPanelSelection(targets, 'canonical');
  }
  readonly read = () => {
    if (!this.borrowed && this.model.disposed)
      this.model = createPropertyPanelSelection(this.targets, 'canonical');
    return this.model;
  };
  readonly subscribe = () => {
    const lease = this.read();
    return () => {
      if (!this.borrowed) lease.dispose();
    };
  };
}

/** Replacement/unmount releases the model; StrictMode can create a fresh one. */
export function usePropertyPanelSelection(
  targets: readonly ResolvedSceneTarget[],
  shared?: OwnedPropertyPanelSelection,
): OwnedPropertyPanelSelection {
  const owner = useMemo(
    () => new PropertyPanelSelectionOwner(targets, shared),
    [targets, shared],
  );
  return useSyncExternalStore(owner.subscribe, owner.read, owner.read);
}
