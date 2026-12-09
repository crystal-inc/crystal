/**
 * Test-only sample font manifest. Exercises the lazy-loader pipeline
 * end-to-end (variable + static families, italic, truncated weight ranges)
 * without a production host wiring a real Google Fonts subset. Lives in the
 * test tree (not the renderer's prod `fonts/manifest.ts`) so no shipped code
 * carries it. Imported by `fontLoader.test.ts`.
 *
 * Coverage:
 *   - Inter — variable, full 100–900 weight range, italic. Exercises the
 *     variable-font registration path (single URL covers every weight).
 *   - Roboto — variable, 100–900, no italic. Variable without italic.
 *   - JetBrains Mono — variable, 100–800, no italic. Truncated weight
 *     range (no 900) — covers CSS Fonts L4 weight-walk fallback.
 *   - Georgia — STATIC, 400 + 700 + italic. Exercises the per-weight,
 *     per-style fetch path (4 binaries: 400, 400-italic, 700, 700-italic).
 *     The URL points at the RFC 6761 `.invalid` TLD because no public CDN
 *     serves Georgia (system font) — fetcher attempts against `.invalid`
 *     fail loudly at the DNS layer rather than silently handing 404 HTML to
 *     the font parser.
 *   - Source Sans 3 — variable, 200–900. Truncated weight range from the
 *     bottom (no 100).
 */
import type { FontManifest } from '../../../../src/shapes/text/fonts/manifest';

export const BUILTIN_SAMPLE_MANIFEST: FontManifest = {
  version: '1',
  entries: [
    {
      family: 'Inter',
      weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
      hasItalic: true,
      variable: true,
      urlTemplate:
        'https://fonts.gstatic.com/s/inter/v13/UcC73FwrK3iLTeHuS_fvQtMwCp50KnMa1ZL7.woff2',
      approxBytes: 280_000,
    },
    {
      family: 'Roboto',
      weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
      hasItalic: false,
      variable: true,
      urlTemplate:
        'https://fonts.gstatic.com/s/roboto/v32/KFOlCnqEu92Fr1MmEU9fBBc4AMP6lQ.woff2',
      approxBytes: 250_000,
    },
    {
      family: 'JetBrains Mono',
      weights: [100, 200, 300, 400, 500, 600, 700, 800],
      hasItalic: false,
      variable: true,
      urlTemplate:
        'https://fonts.gstatic.com/s/jetbrainsmono/v18/tDbY2o-flEEny0FZhsfKu5WU4zr3E_BX0PnT8RD8yK0Q.woff2',
      approxBytes: 220_000,
    },
    {
      family: 'Georgia',
      weights: [400, 700],
      hasItalic: true,
      variable: false,
      urlTemplate:
        'https://fonts.example.invalid/georgia/{weight}-{style}.woff2',
      approxBytes: 90_000,
    },
    {
      family: 'Source Sans 3',
      weights: [200, 300, 400, 500, 600, 700, 800, 900],
      hasItalic: false,
      variable: true,
      urlTemplate:
        'https://fonts.gstatic.com/s/sourcesans3/v15/nwpBtKy2OAdR1K-IwhWudF-R9QMylBJAV3Bo8Ky462U.woff2',
      approxBytes: 240_000,
    },
  ],
};
