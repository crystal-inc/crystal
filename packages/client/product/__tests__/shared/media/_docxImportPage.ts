import { parseDocxForViewer, setWasmSource } from '@extend-ai/react-docx';
import wasmUrl from '@extend-ai/react-docx/docx_wasm_bg.wasm?url';
import { docxImportOptions } from '../../../src/shared/file-preview/renderers/docx/docxImportOptions';
import { documentFixture } from './documentFixtures';

// Served on a different origin from the test document, like native:dev.
Object.assign(globalThis, {
  async __importDocx() {
    setWasmSource(new URL(wasmUrl, import.meta.url).href);
    const bytes = await (await documentFixture('docx')).arrayBuffer();
    const document = await parseDocxForViewer(bytes, docxImportOptions);
    try {
      return JSON.stringify(document.model);
    } finally {
      document.dispose();
    }
  },
});
