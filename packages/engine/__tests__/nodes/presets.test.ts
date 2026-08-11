import { describe, it, expect } from 'vitest';
import { FRAME_PRESETS, FRAME_PRESET_GROUPS } from '../../src/nodes/presets';

describe('frame preset catalog', () => {
  it('gives every preset a unique id', () => {
    const ids = FRAME_PRESETS.map((preset) => preset.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it('flattens every group into FRAME_PRESETS', () => {
    const total = FRAME_PRESET_GROUPS.reduce(
      (sum, group) => sum + group.presets.length,
      0,
    );

    expect(total).toBe(55);

    // Fixed expectations rather than a restatement of the flatMap: these pin
    // that the flat view is a front-to-back concatenation of the groups, so
    // reordering the groups or prepending a preset fails here.
    expect(FRAME_PRESETS).toHaveLength(55);
    expect(FRAME_PRESETS[0]?.id).toBe('iphone-17-pro');
    expect(FRAME_PRESETS.at(-1)?.id).toBe('tiktok-video');
  });

  it('covers the seven built-in groups in display order', () => {
    expect(FRAME_PRESET_GROUPS.map((group) => group.id)).toEqual([
      'phone',
      'tablet',
      'desktop',
      'presentation',
      'watch',
      'paper',
      'social',
    ]);
  });

  // Catches a preset that moved between groups, which leaves the total, the
  // group ids and the non-empty checks all intact.
  it('keeps every group at its expected size', () => {
    expect(
      FRAME_PRESET_GROUPS.map((group) => [group.id, group.presets.length]),
    ).toEqual([
      ['phone', 14],
      ['tablet', 6],
      ['desktop', 7],
      ['presentation', 3],
      ['watch', 5],
      ['paper', 8],
      ['social', 12],
    ]);
  });

  it('labels every group and never ships an empty one', () => {
    // Without this the loop below is vacuous on an empty catalog.
    expect(FRAME_PRESET_GROUPS).toHaveLength(7);

    for (const group of FRAME_PRESET_GROUPS) {
      expect(group.label.length).toBeGreaterThan(0);
      expect(group.presets.length).toBeGreaterThan(0);
    }
  });

  it('gives every preset finite positive dimensions', () => {
    for (const preset of FRAME_PRESETS) {
      expect(Number.isFinite(preset.width)).toBe(true);
      expect(Number.isFinite(preset.height)).toBe(true);
      expect(preset.width).toBeGreaterThan(0);
      expect(preset.height).toBeGreaterThan(0);
    }
  });

  it('names every preset', () => {
    for (const preset of FRAME_PRESETS) {
      expect(preset.name.trim().length).toBeGreaterThan(0);
    }
  });

  /**
   * The catalog is a reference table, so the snapshot below IS the reference —
   * it pins every id, name, width and height, plus which group each preset
   * belongs to and in what order. It is what catches a mis-transcribed
   * dimension or a preset silently moved between groups.
   *
   * Never update it with `-u` / `--update` without reading the resulting diff:
   * an unreviewed update writes the mistake into the reference and the guard is
   * gone. Two things that look like errors but are correct, and must survive any
   * update — paper sizes are CSS px at 72dpi (A4 is 595 × 842, not
   * millimetres), and duplicate dimensions across different presets are
   * intentional (iPhone 17 Pro and iPhone 16 Pro are both 402 × 874).
   */
  it('pins every catalog value', () => {
    expect(FRAME_PRESET_GROUPS).toMatchInlineSnapshot(`
      [
        {
          "id": "phone",
          "label": "Phone",
          "presets": [
            {
              "height": 874,
              "id": "iphone-17-pro",
              "name": "iPhone 17 Pro",
              "width": 402,
            },
            {
              "height": 956,
              "id": "iphone-17-pro-max",
              "name": "iPhone 17 Pro Max",
              "width": 440,
            },
            {
              "height": 852,
              "id": "iphone-16",
              "name": "iPhone 16",
              "width": 393,
            },
            {
              "height": 874,
              "id": "iphone-16-pro",
              "name": "iPhone 16 Pro",
              "width": 402,
            },
            {
              "height": 956,
              "id": "iphone-16-pro-max",
              "name": "iPhone 16 Pro Max",
              "width": 440,
            },
            {
              "height": 932,
              "id": "iphone-16-plus",
              "name": "iPhone 16 Plus",
              "width": 430,
            },
            {
              "height": 932,
              "id": "iphone-14-15-pro-max",
              "name": "iPhone 14 & 15 Pro Max",
              "width": 430,
            },
            {
              "height": 852,
              "id": "iphone-14-15-pro",
              "name": "iPhone 14 & 15 Pro",
              "width": 393,
            },
            {
              "height": 844,
              "id": "iphone-13-14",
              "name": "iPhone 13 & 14",
              "width": 390,
            },
            {
              "height": 926,
              "id": "iphone-14-plus",
              "name": "iPhone 14 Plus",
              "width": 428,
            },
            {
              "height": 812,
              "id": "iphone-13-mini",
              "name": "iPhone 13 mini",
              "width": 375,
            },
            {
              "height": 568,
              "id": "iphone-se",
              "name": "iPhone SE",
              "width": 320,
            },
            {
              "height": 917,
              "id": "android-compact",
              "name": "Android Compact",
              "width": 412,
            },
            {
              "height": 800,
              "id": "android-phone",
              "name": "Android phone",
              "width": 360,
            },
          ],
        },
        {
          "id": "tablet",
          "label": "Tablet",
          "presets": [
            {
              "height": 1133,
              "id": "ipad-mini",
              "name": "iPad mini 8.3"",
              "width": 744,
            },
            {
              "height": 1180,
              "id": "ipad-air-11",
              "name": "iPad Air 11"",
              "width": 820,
            },
            {
              "height": 1194,
              "id": "ipad-pro-11",
              "name": "iPad Pro 11"",
              "width": 834,
            },
            {
              "height": 1366,
              "id": "ipad-pro-13",
              "name": "iPad Pro 13"",
              "width": 1024,
            },
            {
              "height": 960,
              "id": "surface-pro-8",
              "name": "Surface Pro 8",
              "width": 1440,
            },
            {
              "height": 1280,
              "id": "android-tablet",
              "name": "Android tablet",
              "width": 800,
            },
          ],
        },
        {
          "id": "desktop",
          "label": "Desktop",
          "presets": [
            {
              "height": 900,
              "id": "desktop",
              "name": "Desktop",
              "width": 1440,
            },
            {
              "height": 832,
              "id": "macbook-air-13",
              "name": "MacBook Air 13"",
              "width": 1280,
            },
            {
              "height": 982,
              "id": "macbook-pro-14",
              "name": "MacBook Pro 14"",
              "width": 1512,
            },
            {
              "height": 1117,
              "id": "macbook-pro-16",
              "name": "MacBook Pro 16"",
              "width": 1728,
            },
            {
              "height": 720,
              "id": "imac-24",
              "name": "iMac 24"",
              "width": 1280,
            },
            {
              "height": 832,
              "id": "web-1280",
              "name": "Web 1280",
              "width": 1280,
            },
            {
              "height": 1080,
              "id": "web-1920",
              "name": "Web 1920",
              "width": 1920,
            },
          ],
        },
        {
          "id": "presentation",
          "label": "Presentation",
          "presets": [
            {
              "height": 1080,
              "id": "slide-16-9",
              "name": "Slide 16:9",
              "width": 1920,
            },
            {
              "height": 1000,
              "id": "slide-16-10",
              "name": "Slide 16:10",
              "width": 1600,
            },
            {
              "height": 768,
              "id": "slide-4-3",
              "name": "Slide 4:3",
              "width": 1024,
            },
          ],
        },
        {
          "id": "watch",
          "label": "Watch",
          "presets": [
            {
              "height": 251,
              "id": "apple-watch-ultra-49",
              "name": "Apple Watch Ultra 49mm",
              "width": 205,
            },
            {
              "height": 242,
              "id": "apple-watch-45",
              "name": "Apple Watch 45mm",
              "width": 198,
            },
            {
              "height": 215,
              "id": "apple-watch-41",
              "name": "Apple Watch 41mm",
              "width": 176,
            },
            {
              "height": 195,
              "id": "apple-watch-42",
              "name": "Apple Watch 42mm",
              "width": 156,
            },
            {
              "height": 170,
              "id": "apple-watch-38",
              "name": "Apple Watch 38mm",
              "width": 136,
            },
          ],
        },
        {
          "id": "paper",
          "label": "Paper",
          "presets": [
            {
              "height": 1191,
              "id": "paper-a3",
              "name": "A3",
              "width": 842,
            },
            {
              "height": 842,
              "id": "paper-a4",
              "name": "A4",
              "width": 595,
            },
            {
              "height": 595,
              "id": "paper-a5",
              "name": "A5",
              "width": 420,
            },
            {
              "height": 420,
              "id": "paper-a6",
              "name": "A6",
              "width": 297,
            },
            {
              "height": 792,
              "id": "paper-letter",
              "name": "Letter",
              "width": 612,
            },
            {
              "height": 1008,
              "id": "paper-legal",
              "name": "Legal",
              "width": 612,
            },
            {
              "height": 1224,
              "id": "paper-tabloid",
              "name": "Tabloid",
              "width": 792,
            },
            {
              "height": 144,
              "id": "paper-business-card",
              "name": "Business card",
              "width": 252,
            },
          ],
        },
        {
          "id": "social",
          "label": "Social",
          "presets": [
            {
              "height": 1080,
              "id": "instagram-post",
              "name": "Instagram post",
              "width": 1080,
            },
            {
              "height": 1350,
              "id": "instagram-portrait",
              "name": "Instagram portrait",
              "width": 1080,
            },
            {
              "height": 1920,
              "id": "instagram-story",
              "name": "Instagram story",
              "width": 1080,
            },
            {
              "height": 630,
              "id": "facebook-post",
              "name": "Facebook post",
              "width": 1200,
            },
            {
              "height": 856,
              "id": "facebook-cover",
              "name": "Facebook cover",
              "width": 1640,
            },
            {
              "height": 900,
              "id": "x-post",
              "name": "X post",
              "width": 1600,
            },
            {
              "height": 500,
              "id": "x-header",
              "name": "X header",
              "width": 1500,
            },
            {
              "height": 627,
              "id": "linkedin-post",
              "name": "LinkedIn post",
              "width": 1200,
            },
            {
              "height": 396,
              "id": "linkedin-banner",
              "name": "LinkedIn banner",
              "width": 1584,
            },
            {
              "height": 720,
              "id": "youtube-thumbnail",
              "name": "YouTube thumbnail",
              "width": 1280,
            },
            {
              "height": 1440,
              "id": "youtube-banner",
              "name": "YouTube banner",
              "width": 2560,
            },
            {
              "height": 1920,
              "id": "tiktok-video",
              "name": "TikTok video",
              "width": 1080,
            },
          ],
        },
      ]
    `);
  });
});
