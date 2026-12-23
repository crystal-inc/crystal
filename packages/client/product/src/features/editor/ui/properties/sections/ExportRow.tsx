import { Minus } from '@repo/ui-kit/icons';
import type { ExportSetting } from '@repo/engine/nodes';
import { PropertySelect } from '../components/PropertySelect';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';

/** Selectable formats. PNG/JPG raster + SVG vector are attempted; PDF is a
 *  documented v1 gap (`runExport` reports "coming soon" on export): kept in the
 *  list so a `.fig`-imported PDF setting round-trips and displays. */
const FORMAT_OPTIONS: { value: ExportSetting['format']; label: string }[] = [
  { value: 'png', label: 'PNG' },
  { value: 'jpg', label: 'JPG' },
  { value: 'svg', label: 'SVG' },
  { value: 'pdf', label: 'PDF' },
];

/**
 * One export setting on one line: scale and format, with remove in the gutter
 * where there are others.
 * A vector format has no scale, so its format takes the whole line. The stored
 * `suffix` is kept as it is. It has no field here for now.
 */
export function ExportRow({
  setting,
  onUpdate,
  onRemove,
}: {
  setting: ExportSetting;
  onUpdate: (patch: Partial<ExportSetting>) => void;
  onRemove?: () => void;
}) {
  return (
    <Properties.Field
      gutter={
        onRemove ? (
          <IconButton
            icon={Minus}
            variant='compact'
            tooltip='Remove export'
            ariaLabel='Remove export'
            onClick={onRemove}
          />
        ) : undefined
      }
    >
      <div className='flex min-w-0 gap-2'>
        {setting.format !== 'svg' && (
          <PropertyInput
            ariaLabel='Scale'
            value={setting.scale}
            suffix='×'
            min={0.1}
            step={1}
            onChange={(v) => onUpdate({ scale: v })}
            className='w-[60px] shrink-0'
          />
        )}
        <PropertySelect
          aria-label='Export format'
          value={setting.format}
          onChange={(v) => {
            const format = v as ExportSetting['format'];
            onUpdate(format === 'svg' ? { format, scale: 1 } : { format });
          }}
          options={FORMAT_OPTIONS}
          className='min-w-0 flex-1'
        />
      </div>
    </Properties.Field>
  );
}
