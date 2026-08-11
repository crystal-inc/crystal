import { useMemo } from 'react';
import type { ExportSetting } from '@repo/engine/nodes';
import { useSceneNode } from '@/features/editor/core/stores/scene';
import { setExportSettings } from '@/features/editor/core/operations/exportSettings';
import { runExport } from '@/features/editor/core/operations/runExport';
import { reportOpFailure } from '@/features/editor/core/operations/reportOpFailure';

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
export function useExportSettings(ids: readonly string[]) {
  const nodeId = ids[0] ?? '';
  const node = useSceneNode(nodeId);

  const settings = useMemo(
    () => node?.components.exportSettings?.settings ?? [],
    [node],
  );

  const write = (next: ExportSetting[]) => {
    if (!nodeId) return;
    reportOpFailure(
      setExportSettings({ nodeId, settings: next }),
      'Update export settings',
    );
  };

  return {
    settings,
    addExport: () => write([...settings, makeDefaultExportSetting()]),
    updateExport: (index: number, patch: Partial<ExportSetting>) => {
      const current =
        settings.length > 0 ? settings : [makeDefaultExportSetting()];
      write(current.map((s, i) => (i === index ? { ...s, ...patch } : s)));
    },
    removeExport: (index: number) =>
      write(settings.filter((_, i) => i !== index)),
    runExport: (setting: ExportSetting) => {
      if (nodeId) void runExport({ nodeId, setting });
    },
  };
}
