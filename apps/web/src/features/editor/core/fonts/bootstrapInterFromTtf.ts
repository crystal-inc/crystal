/**
 * Bootstrap Inter at app start. Registers 4 (weight, italic) tuples from
 * bundled `InterVariable.ttf` + `InterVariable-Italic.ttf` via
 * `registerFont` — which under the hood registers BOTH with harfbuzzjs
 * (drives SDF baking + canvas paint) AND with `document.fonts` (drives
 * Canvas2D `measureText` in `wrap.ts` / `truncate.ts` and the PM-editor
 * contenteditable's CSS @font-face). One bundled TTF, one register call
 * per slot, two registries kept in lockstep.
 */
import interVariable from '@/assets/fonts/InterVariable.ttf?url';
import interVariableItalic from '@/assets/fonts/InterVariable-Italic.ttf?url';
import { registerFont } from '@repo/renderer';
import axios from 'axios';

interface Variant {
  url: string;
  family: string;
  weight: number;
  italic: boolean;
}

// Four (weight, italic) slots covered by two variable TTFs. The italic
// TTF is registered twice — once at 400 and once at 700 — so the SDF
// bake instances both weights from the same buffer via `wght` axis
// variations. Without per-slot `axes`, the second registration would
// bake at the TTF's default `wght` (400) and Bold-italic would visually
// render as Regular-italic.
const VARIANTS: readonly Variant[] = [
  { url: interVariable,       family: 'Inter', weight: 400, italic: false },
  { url: interVariable,       family: 'Inter', weight: 700, italic: false },
  { url: interVariableItalic, family: 'Inter', weight: 400, italic: true  },
  { url: interVariableItalic, family: 'Inter', weight: 700, italic: true  },
];

let bootstrapped: Promise<void> | null = null;

/**
 * Fetch the two bundled Inter TTFs and register all four
 * (weight, italic) slots. Idempotent — concurrent callers share the
 * in-flight promise; on failure the memo resets so a later call can
 * retry from a clean state.
 *
 * Axios is used for symmetry with `bootstrapWebFonts` — non-2xx responses
 * throw automatically with a structured error so we don't hand HTML
 * error-page bytes to harfbuzzjs.
 */
export function bootstrapInterFromTtf(): Promise<void> {
  if (bootstrapped) return bootstrapped;
  bootstrapped = (async () => {
    try {
      const [regular, italic] = await Promise.all([
        axios
          .get<ArrayBuffer>(interVariable, { responseType: 'arraybuffer' })
          .then((r) => r.data),
        axios
          .get<ArrayBuffer>(interVariableItalic, { responseType: 'arraybuffer' })
          .then((r) => r.data),
      ]);
      await Promise.all(
        VARIANTS.map((v) =>
          registerFont(v.family, v.italic ? italic : regular, {
            weight: v.weight,
            italic: v.italic,
            axes: { wght: v.weight },
          }),
        ),
      );
    } catch (err) {
      bootstrapped = null;
      console.error('[bootstrapInterFromTtf] Inter registration failed:', err);
      throw err;
    }
  })();
  return bootstrapped;
}
