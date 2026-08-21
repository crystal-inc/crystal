/**
 * Ambient declaration for the Emscripten ES6 glue (`@repo/render-core`).
 *
 * The glue is generated JS with no `.d.ts`. `loadRenderCore.web.ts` already casts
 * the default export to the precise `RenderCoreModule` factory shape, so this
 * just needs to silence the implicit-any module-resolution error. Scoped to the
 * generated loader entrypoint; the runtime-facing shape is declared alongside
 * the loader wrapper.
 */
declare module '@repo/render-core/dist/render_core.js' {
  const createModule: (arg?: Record<string, unknown>) => Promise<unknown>;
  export default createModule;
}
