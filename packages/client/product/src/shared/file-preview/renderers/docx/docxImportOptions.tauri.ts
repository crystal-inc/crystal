import InlineDocxWorker from '@extend-ai/react-docx/import-worker?worker&inline';
import workerModuleUrl from '@extend-ai/react-docx/import-worker?url';

function createWorker(): Worker {
  if (!import.meta.env.DEV) return new InlineDocxWorker();
  // Native dev loads Vite modules from a different origin than its document.
  // A Blob worker inherits the document origin; its module import uses CORS.
  const module = new URL(workerModuleUrl, import.meta.url).href;
  const source = URL.createObjectURL(
    new Blob(
      [
        `import ${JSON.stringify(module)}; URL.revokeObjectURL(import.meta.url);`,
      ],
      { type: 'text/javascript' },
    ),
  );
  try {
    const worker = new Worker(source, { type: 'module', name: 'docx-import' });
    worker.addEventListener('error', () => URL.revokeObjectURL(source), {
      once: true,
    });
    return worker;
  } catch (error) {
    URL.revokeObjectURL(source);
    throw error;
  }
}

export const docxImportOptions = {
  useWorker: 'required',
  createWorker,
} as const;
