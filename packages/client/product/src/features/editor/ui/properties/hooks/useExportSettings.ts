import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useMemo } from 'react';
import type { ExportSetting } from '@repo/engine/nodes';
import { runHtmlExport } from '@/features/editor/core/operations/runHtmlExport';
import { runExport } from '@/features/editor/core/operations/runExport';
import type { ResolvedSceneTarget } from '@repo/engine/scene';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { useEditSelection } from './useEditSelection';
import { PROPERTY_TARGET } from '../propertyTargets';

/** A fresh export row — PNG @1× with no suffix (the common design-tool default). */
export function makeDefaultExportSetting(): ExportSetting {
  return { format: 'png', scale: 1, suffix: '', contentsOnly: true };
}

/**
 * Reactive export-settings bindings for a selection.
 *
 * The list + every mutator operate on the PRIMARY selected node (`ids[0]`),
 * matching the whole-array-replace `setExportSettings` op (mirrors `useLayoutGrids`
 * over `setLayoutGrids`); add / update / remove each merge onto the current array,
 * then write the whole thing. `runExport(setting)` resolves the format to the
 * SVG serializer (X1) or the render-core raster channel (X2) and downloads.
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

  const shown = () =>
    settings.length > 0 ? settings : [makeDefaultExportSetting()];

  const write = (next: ExportSetting[]) => {
    edit('Update export settings', ({ target }) =>
      createSetPropertyIntent(target, PROPERTY_TARGET.exportSettings, next),
    );
  };

  return {
    settings,
    canExportHtml: targets.some((target) => target.target.kind === 'node'),
    runHtmlExport: () => {
      const nodeIds = targets.flatMap((target) =>
        target.target.kind === 'node' ? [target.target.nodeId] : [],
      );
      if (nodeIds.length) void runHtmlExport({ nodeIds }, canvas ?? undefined);
    },
    // The panel always shows one row, the virtual default, when nothing is
    // stored — so adding to an empty list adds a SECOND row beside it.
    addExport: () => write([...shown(), makeDefaultExportSetting()]),
    updateExport: (index: number, patch: Partial<ExportSetting>) => {
      write(shown().map((s, i) => (i === index ? { ...s, ...patch } : s)));
    },
    removeExport: (index: number) =>
      write(settings.filter((_, i) => i !== index)),
    runExport: (setting: ExportSetting) => {
      if (primary?.target.kind === 'node') {
        void runExport(
          { nodeId: primary.target.nodeId, setting },
          canvas ?? undefined,
        );
      }
    },
  };
}
