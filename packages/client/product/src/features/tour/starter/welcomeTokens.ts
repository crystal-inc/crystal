/**
 * The welcome canvas's tokens: Crystal's brand and headlines, the board's paper, notes and editor
 * chrome, and the `color` set Lumen's plan card switches between Light and Dark.
 */
const shadow = (color: string, y: number, radius: number, spread: number) =>
  `{"parts":{"type":"dropShadow","color":"${color}","x":"0","y":"${y}","radius":"${radius}","spread":"${spread}"}}`;

export const WELCOME_TOKENS = `<Tokens id="brand" name="Brand">
  color brand.color { cobalt: #2A3BD6; deep: #101B6B; mist: #B3BCF4; paper: #F6F6F3; ink: #0E0F14; muted: #737373; white: #FFFFFF; }
  color board.color { paper: #FFFFFF; card: #FFFFFF; ink: #0A0A0D; muted: #737373; faint: #A3A3A8; label: #6B6B74; subtle: #55555E; keyLabel: #0A0A0D61; hairline: #0A0A0D0F; line: #0A0A0D17; edge: #0A0A0D1F; swatch: #0A0A0D24; select: #0D99FF; selectTint: #0D99FF1A; component: #9747FF; field: #F0F0F0; lights: #DCDDE3; cobalt: #1336C4; live: #EEF0FD; onDark: #FFFFFFB3; onDarkSoft: #FFFFFFC7; terminal: #0B0B0B; terminalLine: #FFFFFF24; terminalLights: #FFFFFF38; terminalMuted: #FFFFFF9E; terminalFaint: #FFFFFF61; terminalBlue: #8CA6F7; }
  color note.color { butter: #FDF0C2; mist: #DFE3FB; peach: #FBDDE3; paper: #FFFFFF; text: #3B3B44; number: #0A0A0D73; slot: #0A0A0D38; }
  fontFamily brand.font { sans: "Inter"; mono: "JetBrains Mono"; }
  fontSize brand.size { display: 96; headline: 64; lede: 24; title: 28; heading: 26; body: 17; label: 13; }
  fontSize board.size { intro: 28; price: 36; hero: 34; priceSmall: 30; noteTitle: 17; button: 16; plan: 16; mini: 15; note: 14; planSmall: 14; legend: 13; ui: 12; layer: 11.5; small: 11; tiny: 10; micro: 9.5; }
  lineHeight board.leading { intro: 125%; }
  fontWeight brand.weight { regular: 400; medium: 500; semibold: 600; }
  borderRadius brand.radius { card: 28; tile: 20; chip: 999; }
  borderRadius board.radius { card: 12; key: 18; plan: 14; tile: 16; panel: 10; chip: 8; field: 6; swatch: 4; note: 2; pill: 999; }
  effect board.effect { card: ${shadow('#0A0A0D24', 12, 28, -14)}; raised: ${shadow('#0A0A0D1A', 4, 12, -6)}; note: ${shadow('#0A0A0D47', 10, 20, -10)}; lift: ${shadow('#0A0A0D38', 12, 32, 0)}; glow: ${shadow('#1336C466', 2, 8, -2)}; terminal: ${shadow('#0A1F7A4D', 12, 28, -10)}; }
</Tokens>
<Tokens id="light" name="Light">
  color color { surface: #FFFFFF; text: #0A0A0D; muted: #737373; line: #0A0A0D1F; }
</Tokens>
<Tokens id="dark" name="Dark">
  color color { surface: #0A0A0D; text: #FFFFFF; muted: #FFFFFF9E; line: #FFFFFF38; }
</Tokens>
<Themes>
  <ThemeGroup id="mode" name="Mode" active="light">
    <Theme id="light" name="Light" sets={{"brand":"enabled","light":"enabled","dark":"disabled"}} />
    <Theme id="dark" name="Dark" sets={{"brand":"enabled","light":"disabled","dark":"enabled"}} />
  </ThemeGroup>
</Themes>`;
