import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { URL } from 'node:url';

// The real editor imports cursor SVGs as Vite ?raw modules and bundled assets
// (fonts) as ?url modules. The headless perf runner uses Node directly, so teach
// only this runner those two imports: ?raw is the file's text, ?url its address.
const PRODUCTION_ENV = '({DEV:false,PROD:true,MODE:"production"})';

function moduleExporting(value) {
  const source = `export default ${JSON.stringify(value)};`;
  return {
    url: `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`,
    shortCircuit: true,
  };
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('?url')) {
      const resolved = nextResolve(specifier.slice(0, -'?url'.length), context);
      return moduleExporting(resolved.url);
    }
    if (!specifier.endsWith('.svg?raw')) {
      return nextResolve(specifier, context);
    }
    const svg = readFileSync(new URL(specifier, context.parentURL), 'utf8');
    return moduleExporting(svg);
  },
  // Product modules read Vite's `import.meta.env` build constants, some of
  // them at module scope. Node defines no such object, so give this runner the
  // values a production build has: every DEV-only branch stays off, which is
  // also what keeps the measured path the shipped one.
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (
      !url.startsWith('file:') ||
      url.includes('/node_modules/') ||
      loaded.source == null
    ) {
      return loaded;
    }
    const source =
      typeof loaded.source === 'string'
        ? loaded.source
        : Buffer.from(loaded.source).toString('utf8');
    if (!source.includes('import.meta.env')) return loaded;
    return {
      ...loaded,
      source: source.replaceAll('import.meta.env', PRODUCTION_ENV),
    };
  },
});
