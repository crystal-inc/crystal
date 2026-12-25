// Discover the lazy source readers before a dev session starts. Discovering a parser
// during a folder import makes Vite reload the editor and discard the active operation.
export const sourceProjectPrebundle = [
  ...[
    '@angular/compiler',
    '@babel/parser',
    '@vue/compiler-dom/dist/compiler-dom.esm-browser.prod.js',
    'entities/decode',
    'parse5',
    'svelte/compiler',
  ].map((name) => '@repo/code-link > ' + name),
  'tailwindcss',
  'css-tree',
];
