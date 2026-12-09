import type { FigmaExportSettings, FigmaNodeChange } from './parseFigFile';
import type { ExportSetting } from '@repo/engine/nodes';
import type { PushWarning } from './importWarnings';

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
 * 1× (a lossy conversion — the pixel target is dropped, reported via `push`).
 * Absent constraint → Figma's default of 1×. `normalizedFrom` names the dropped
 * constraint type when a normalization happened, else `undefined`.
 */
function mapScale(constraint: FigmaExportSettings['constraint']): {
  scale: number;
  normalizedFrom?: string;
} {
  if (!constraint) return { scale: 1 };
  const type = (constraint.type ?? 'CONTENT_SCALE').toUpperCase();
  if (type.includes('SCALE')) return { scale: constraint.value ?? 1 };
  // WIDTH / HEIGHT — no scalar equivalent; fall back to 1×.
  return { scale: 1, normalizedFrom: type };
}

/**
 * Convert a Figma node's `exportSettings` array into the engine's neutral
 * `ExportSetting[]`. Returns `[]` when the node carries no export settings.
 *
 * Never-silent (routes through the lossy-report `push`):
 *  - an unrepresentable `imageType` (e.g. WEBP) → the entry is dropped + warned.
 *  - a WIDTH / HEIGHT export constraint → normalized to 1× (the pixel target is
 *    dropped) + warned; only SCALE targets map to the engine's scalar `scale`.
 */
export function convertExportSettings(
  nc: FigmaNodeChange,
  push?: PushWarning,
): ExportSetting[] {
  const raw = nc.exportSettings;
  if (!raw || raw.length === 0) return [];

  const result: ExportSetting[] = [];
  for (const e of raw) {
    const format = mapFormat(e.imageType);
    if (!format) {
      push?.(
        'Export',
        `An unsupported "${e.imageType ?? 'unknown'}" export format was dropped`,
      );
      continue;
    }

    // Current Figma ExportSettingsSVG has no size constraint; scale belongs to
    // ExportSettingsImage only. Old/internal files can still carry one, so keep
    // the engine's required field neutral and surface the discarded legacy data.
    const svgHadConstraint = format === 'svg' && e.constraint != null;
    const { scale: mappedScale, normalizedFrom } = mapScale(e.constraint);
    const scale = format === 'svg' ? 1 : mappedScale;
    if (svgHadConstraint) {
      push?.(
        'Export',
        'A legacy SVG scale constraint was normalized to 1× (current Figma SVG exports have no scale constraint)',
      );
    }
    if (normalizedFrom) {
      const dimension = normalizedFrom.includes('WIDTH') ? 'width' : 'height';
      if (format !== 'svg')
        push?.(
          'Export',
          `A fixed-${dimension} export target was normalized to 1× (only scale export targets are supported)`,
        );
    }

    const setting: ExportSetting = { format, scale, suffix: e.suffix ?? '' };
    if (e.contentsOnly != null) setting.contentsOnly = e.contentsOnly;
    result.push(setting);
  }
  return result;
}
