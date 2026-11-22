// The Blob inherits the document's origin. Its import keeps the module's own URL
// for relative assets, including WASM, even when Vite serves a native dev document.
export function createSameOriginModuleWorker(
  moduleUrl: URL,
  name?: string,
): Worker {
  const url = URL.createObjectURL(
    new Blob(
      [
        `import ${JSON.stringify(moduleUrl.href)}; URL.revokeObjectURL(import.meta.url);`,
      ],
      { type: 'text/javascript' },
    ),
  );
  try {
    return new Worker(url, { type: 'module', name });
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}
