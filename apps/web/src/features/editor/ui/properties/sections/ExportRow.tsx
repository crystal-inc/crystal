import { Download, X } from 'lucide-react';
import type { ExportSetting } from '@repo/engine/nodes';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { Select } from '@repo/ui-kit/inputs/Select';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';

/** Selectable formats. PNG/JPG raster + SVG vector are attempted; PDF is a
 *  documented v1 gap (`runExport` reports "coming soon" on export) — kept in the
 *  list so a `.fig`-imported PDF setting round-trips and displays. */
const FORMAT_OPTIONS: { value: ExportSetting['format']; label: string }[] = [
  { value: 'png', label: 'PNG' },
  { value: 'jpg', label: 'JPG' },
  { value: 'svg', label: 'SVG' },
  { value: 'pdf', label: 'PDF' },
];

/** One export row: format select + scale + suffix, with per-row Export + remove. */
export function ExportRow({
  setting,
  onUpdate,
  onRemove,
  onExport,
}: {
  setting: ExportSetting;
  onUpdate: (patch: Partial<ExportSetting>) => void;
  onRemove: () => void;
  onExport: () => void;
}) {
  return (
    <Properties.Stack gap="1.5">
      <Properties.Field gutter={<IconButton icon={X} variant="compact" title="Remove export" onClick={onRemove} />}>
        <div className="flex items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <Select
              aria-label="Export format"
              value={setting.format}
              onChange={(v) => onUpdate({ format: v as ExportSetting['format'] })}
              options={FORMAT_OPTIONS}
            />
          </div>
          <IconButton icon={Download} variant="compact" title="Export" onClick={onExport} />
        </div>
      </Properties.Field>

      <Properties.Field>
        <Properties.Grid>
          <PropertyInput
            ariaLabel="Scale"
            label="Scale"
            value={setting.scale}
            min={0.1}
            step={1}
            onChange={(v) => onUpdate({ scale: v })}
          />
          <SuffixInput suffix={setting.suffix} onCommit={(suffix) => onUpdate({ suffix })} />
        </Properties.Grid>
      </Properties.Field>
    </Properties.Stack>
  );
}

/** Suffix text field — draft + commit-on-Enter/blur via `useDraftEditor`
 *  (identity parse: any string is a valid suffix). */
function SuffixInput({ suffix, onCommit }: { suffix: string; onCommit: (next: string) => void }) {
  const { bindings } = useDraftEditor<string>({ external: suffix, onCommit });
  return (
    <input
      type="text"
      aria-label="Suffix"
      placeholder="Suffix"
      {...bindings}
      className="h-7 w-full rounded bg-[var(--panel-input-bg)] px-2 text-label text-foreground focus:outline-none"
    />
  );
}
