/**
 * The welcome canvas's tokens: Crystal's brand and step titles, the steps' paper and editor
 * chrome, and the `color` set whose accent Lumen's plan card switches between Light and Dark.
 */
const shadow = (color: string, y: number, radius: number, spread: number) =>
  `{"parts":{"type":"dropShadow","color":"${color}","x":"0","y":"${y}","radius":"${radius}","spread":"${spread}"}}`;

export const WELCOME_TOKENS = `<Tokens id="brand" name="Brand">
  color brand.color { cobalt: #2A3BD6; deep: #101B6B; mist: #B3BCF4; paper: #F6F6F3; ink: #0E0F14; muted: #737373; white: #FFFFFF; }
  color board.color { badge: #0A0A0D; paper: #FFFFFF; card: #FFFFFF; ink: #0A0A0D; muted: #737373; faint: #A3A3A8; label: #6B6B74; subtle: #55555E; keyLabel: #0A0A0D61; hairline: #0A0A0D0F; line: #0A0A0D17; edge: #0A0A0D1F; swatch: #0A0A0D24; select: #0D99FF; selectTint: #0D99FF1A; component: #9747FF; field: #F0F0F0; lights: #DCDDE3; cobalt: #1336C4; onDark: #FFFFFFB3; window: #FAFAFA; windowEdge: #0A0A0D12; call: #3550E0; callArgs: #0A0A0DA8; caret: #0A0A0DB3; }
  fontFamily brand.font { sans: "Inter"; mono: "JetBrains Mono"; }
  fontSize brand.size { display: 96; step: 56; lead: 20; title: 28; heading: 26; body: 17; label: 13; }
  fontSize board.size { caption: 15; price: 36; priceSmall: 30; noteTitle: 17; button: 16; plan: 16; planSmall: 14; ui: 12; layer: 11.5; small: 11; tiny: 10; micro: 9.5; }
  lineHeight board.leading { chat: 150%; }
  fontWeight brand.weight { regular: 400; medium: 500; semibold: 600; }
  borderRadius brand.radius { card: 28; tile: 20; chip: 999; }
  borderRadius board.radius { card: 12; key: 18; plan: 14; tile: 16; panel: 10; chip: 8; field: 6; swatch: 4; pill: 999; }
  effect board.effect { raised: ${shadow('#0A0A0D1A', 4, 12, -6)}; }
</Tokens>
<Tokens id="light" name="Light">
  color color { accent: #0A0A0D; onAccent: #FFFFFF; }
</Tokens>
<Tokens id="dark" name="Dark">
  color color { accent: #FFFFFF; onAccent: #0A0A0D; }
</Tokens>
<Themes>
  <ThemeGroup id="mode" name="Mode" active="light">
    <Theme id="light" name="Light" sets={{"brand":"enabled","light":"enabled","dark":"disabled"}} />
    <Theme id="dark" name="Dark" sets={{"brand":"enabled","light":"disabled","dark":"enabled"}} />
  </ThemeGroup>
</Themes>`;
