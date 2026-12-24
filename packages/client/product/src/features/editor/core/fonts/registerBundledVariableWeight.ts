import type { UsedFont } from '@repo/engine/nodes';
import {
  getAllRegistered,
  getRegisteredAllSubsets,
  registerFont,
} from '@repo/renderer';
import { inspectFontFace } from '@repo/shared';

/**
 * Make a weight resident from the app's own variable face when that face
 * draws it. The bundled Inter is one variable binary (`wght` 100–900) but is
 * registered at 400 and 700 only, so any other weight a design asks for (an
 * imported page's 375 or 420) found no face of its own: the canvas drew the
 * nearest registered weight instead, and a detached render (look, export)
 * failed it as missing. Registering the same bytes at the asked weight, its
 * `wght` axis pinned there, draws the real instance everywhere.
 *
 * Answers whether the weight is now served by a bundled face. A tuple that
 * already has a face, or a family with no bundled variable face covering the
 * weight, is left to the caller's usual path.
 */
export async function registerBundledVariableWeight(
  font: UsedFont,
): Promise<boolean> {
  if (getRegisteredAllSubsets(font.family, font.weight, font.italic).length)
    return false;
  const source = getAllRegistered().find((face) => {
    if (
      face.family !== font.family ||
      face.italic !== font.italic ||
      face.bundled !== true ||
      face.subsetTag !== undefined
    )
      return false;
    const axis = inspectFontFace(new Uint8Array(face.buffer))?.weightAxis;
    return !!axis && font.weight >= axis.min && font.weight <= axis.max;
  });
  if (!source) return false;
  await registerFont(font.family, source.buffer.slice(0), {
    weight: font.weight,
    italic: font.italic,
    axes: { wght: font.weight },
    bundled: true,
  });
  return true;
}
