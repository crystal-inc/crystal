import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useMemo } from 'react';
import type { ExportSetting } from '@repo/engine/nodes';
import { exportNodes } from '@/features/editor/core/operations/exportNodes';
import type { ResolvedSceneTarget } from '@repo/engine/scene';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { useEditSelection } from './useEditSelection';
import { PROPERTY_TARGET } from '../propertyTargets';

/** A fresh export row: PNG @1× with no suffix (the common design-tool default). */
export function makeDefaultExportSetting(): ExportSetting {
  return { format: 'png', scale: 1, suffix: '', contentsOnly: true };
}

/**
 * Reactive export-settings bindings for a selection.
 *
 * The list shown is the PRIMARY selected node's (`targets[0]`); update / remove each
 * merge onto that array, then write the whole thing to every selected node.
 * `exportSelection` exports every selected node with the settings shown, a file each.
 */
export function useExportSettings(targets: readonly ResolvedSceneTarget[]) {
  const edit = useEditSelection(targets);
  const canvas = useOptionalCanvasSession();
  const primary = targets[0];
  const node = primary?.node;

  const settings = useMemo(
    () => node?.components.exportSettings?.settings ?? [],
    [node],
  );

  // With nothing stored the panel shows one row, the virtual default.
  const shown = () =>
    settings.length > 0 ? settings : [makeDefaultExportSetting()];

  const write = (next: ExportSetting[]) => {
    edit('Update export settings', ({ target }) =>
      createSetPropertyIntent(target, PROPERTY_TARGET.exportSettings, next),
    );
  };

  return {
    settings,
    updateExport: (index: number, patch: Partial<ExportSetting>) => {
      write(shown().map((s, i) => (i === index ? { ...s, ...patch } : s)));
    },
    removeExport: (index: number) =>
      write(settings.filter((_, i) => i !== index)),
    exportSelection: () => {
      const exports = targets.flatMap(({ target }) =>
        target.kind === 'node'
          ? shown().map((setting) => ({ nodeId: target.nodeId, setting }))
          : [],
      );
      void exportNodes(exports, canvas ?? undefined);
    },
  };
}
