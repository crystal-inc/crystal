import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { startDocumentTransportFaultProxy } from '../services/authStack/documentTransportFaultProxy.ts';
test('cold offline recovery uses a real unavailable transport and can reconnect to the same owned server', async () => {
  const backend = createServer((_request, response) => response.end('owned'));
  await new Promise<void>((resolve) => backend.listen(0, '127.0.0.1', resolve));
  const address = backend.address();
  if (!address || typeof address === 'string') throw Error('No server');
  const proxy = await startDocumentTransportFaultProxy({
    publicPort: 0,
    backendOrigin: `http://127.0.0.1:${address.port}`,
    webOrigin: 'http://localhost:5172',
  });
  try {
    proxy.setUnavailable!(true);
    assert.equal((await fetch(proxy.apiOrigin + '/auth/session')).status, 503);
    proxy.setUnavailable!(false);
    assert.equal(
      await (await fetch(proxy.apiOrigin + '/auth/session')).text(),
      'owned',
    );
  } finally {
    await proxy.stop();
    await new Promise<void>((resolve) => backend.close(() => resolve()));
  }
});
