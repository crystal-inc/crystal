import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { Properties } from '../index';
import { useExportSettings } from '../hooks/useExportSettings';
import { ExportRow } from './ExportRow';

/**
 * The Export authoring section (layer E — the point of the feature). Mirrors the
 * Effects / Layout-grid array-editor UX: a `SectionAddButton` "+" appends a
 * default export row, each row edits format / scale / suffix, and a per-row
 * Export button runs the export (SVG via the pure-engine serializer, PNG/JPG via
 * render-core) and downloads. Available for any node type; edits the primary
 * selected node's `exportSettings` component.
 */
export function ExportSection({ ids }: { ids: readonly string[] }) {
  const { settings, addExport, updateExport, removeExport, runExport } = useExportSettings(ids);

  return (
    <Properties.Section
      label="Export"
      action={<SectionAddButton label="Add export" onClick={addExport} />}
    >
      <Properties.Stack gap="1.5">
        {settings.map((setting, i) => (
          <ExportRow
            key={i}
            setting={setting}
            onUpdate={(patch) => updateExport(i, patch)}
            onRemove={() => removeExport(i)}
            onExport={() => runExport(setting)}
          />
        ))}
        {settings.length === 0 && (
          <div className="flex items-center h-7 text-[11px] text-foreground-muted italic opacity-60">
            No export settings
          </div>
        )}
      </Properties.Stack>
    </Properties.Section>
  );
}
