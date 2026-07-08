import type { FigmaExportSettings, FigmaNodeChange } from './parseFigFile';
import type { ExportSetting } from '@repo/engine/nodes';

/**
 * Map a Figma `imageType` enum to the engine's export format. Accepts the
 * internal `.fig` kiwi enum names (`PNG` / `JPG` / `SVG` / `PDF`) and is
 * tolerant of plugin-API-style aliases (`JPEG`). Unknown formats → null (the
 * entry is dropped — the engine models exactly these four).
 */
function mapFormat(raw: string | undefined): ExportSetting['format'] | null {
  const t = (raw ?? 'PNG').toUpperCase();
  if (t.includes('PNG')) return 'png';
  if (t.includes('JPG') || t.includes('JPEG')) return 'jpg';
  if (t.includes('SVG')) return 'svg';
  if (t.includes('PDF')) return 'pdf';
  return null;
}

/**
 * Derive the export scale from a Figma export constraint. Only a SCALE
 * constraint maps cleanly to the engine's `scale` field; WIDTH / HEIGHT
 * constraints have no scalar equivalent in our superset, so they normalize to
 * 1× (a documented lossy conversion — the pixel target is dropped). Absent
 * constraint → Figma's default of 1×.
 */
function mapScale(constraint: FigmaExportSettings['constraint']): number {
  if (!constraint) return 1;
  const type = (constraint.type ?? 'CONTENT_SCALE').toUpperCase();
  if (type.includes('SCALE')) return constraint.value ?? 1;
  // WIDTH / HEIGHT — no scalar equivalent; fall back to 1×.
  return 1;
}

/**
 * Convert a Figma node's `exportSettings` array into the engine's neutral
 * `ExportSetting[]`. Entries with an unrepresentable format are skipped.
 * Returns `[]` when the node carries no export settings.
 */
export function convertExportSettings(nc: FigmaNodeChange): ExportSetting[] {
  const raw = nc.exportSettings;
  if (!raw || raw.length === 0) return [];

  const result: ExportSetting[] = [];
  for (const e of raw) {
    const format = mapFormat(e.imageType);
    if (!format) continue;

    const setting: ExportSetting = {
      format,
      scale: mapScale(e.constraint),
      suffix: e.suffix ?? '',
    };
    if (e.contentsOnly != null) setting.contentsOnly = e.contentsOnly;
    result.push(setting);
  }
  return result;
}
