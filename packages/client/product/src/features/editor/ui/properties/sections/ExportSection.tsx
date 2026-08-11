import { Properties } from '../index';
import {
  makeDefaultExportSetting,
  useExportSettings,
} from '../hooks/useExportSettings';
import { ExportRow } from './ExportRow';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';

/**
 * The Export authoring section (layer E — the point of the feature). Mirrors the
 * The section always exposes one useful default (PNG @1×) when the node has no
 * stored settings. Editing that virtual row materializes it in `exportSettings`;
 * existing stored rows continue to render normally.
 */
export function ExportSection({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const { settings, updateExport, removeExport, runExport } = useExportSettings(
    selection.targets,
  );
  const visibleSettings =
    settings.length > 0 ? settings : [makeDefaultExportSetting()];

  return (
    <Properties.Section label='Export' defaultOpen={false}>
      <Properties.Stack gap='1.5'>
        {visibleSettings.map((setting, i) => (
          <ExportRow
            key={i}
            setting={setting}
            onUpdate={(patch) => updateExport(i, patch)}
            onRemove={() => removeExport(i)}
            onExport={() => runExport(setting)}
          />
        ))}
      </Properties.Stack>
    </Properties.Section>
  );
}
