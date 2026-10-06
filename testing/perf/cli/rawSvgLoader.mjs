import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { URL } from 'node:url';

// The real editor imports cursor SVGs as Vite ?raw modules. The headless perf
// runner uses Node directly, so teach only this runner the same raw-text import.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (!specifier.endsWith('.svg?raw')) {
      return nextResolve(specifier, context);
    }
    const svg = readFileSync(new URL(specifier, context.parentURL), 'utf8');
    const source = `export default ${JSON.stringify(svg)};`;
    return {
      url: `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`,
      shortCircuit: true,
    };
  },
});
