/**
 * Output names for emitted assets, shared by an app's main build and its worker builds.
 *
 * A module that loads WASM is bundled both into the page and into the workers that
 * import it. Under different naming schemes each build emitted its own copy of the
 * same binary (`render_core.<hash>.wasm` beside `render_core-<hash>.wasm`), shipping
 * every such WASM twice. One scheme gives both builds the same file name, so the
 * binary is emitted once.
 */
export function buildAssetFileNames(asset: { readonly name?: string }): string {
  return asset.name?.endsWith('.wasm')
    ? 'assets/[name].[hash].wasm'
    : 'assets/[name].[hash][extname]';
}
