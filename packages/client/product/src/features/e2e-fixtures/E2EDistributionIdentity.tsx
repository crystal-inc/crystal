import { useState } from 'react';
import type { ProductRuntimeContext } from '@/features/product-access/ProductAccessProvider';
import { getClientHost } from '@/platform';
import {
  installDistributionTransportRecorder,
  readDistributionTransport,
  resetDistributionTransport,
} from './distributionTransport';
installDistributionTransportRecorder();
export function E2EDistributionIdentity({
  context,
}: {
  context: ProductRuntimeContext;
}) {
  const [, refresh] = useState(0);
  const full = context.kind === 'online' && context.access.edition === 'pro';
  return (
    <div className='sr-only'>
      <input
        readOnly
        aria-label='E2E product access'
        value={JSON.stringify({
          edition: full ? 'pro' : 'free',
          access: context.kind === 'online' ? context.access : null,
          userId:
            context.kind === 'online'
              ? context.access.userId
              : context.accountId,
          offline: context.kind === 'local-library',
          ai: full,
          cloud: full,
          localLibrary: !!getClientHost().localLibrary,
          requiresNative: !full && !getClientHost().localLibrary,
        })}
      />
      <button
        aria-label='Revalidate E2E product access'
        onClick={() => window.dispatchEvent(new Event('focus'))}
      />
      <button
        aria-label='Reset E2E transport recording'
        onClick={() => {
          resetDistributionTransport();
          refresh((value) => value + 1);
        }}
      />
      <button
        aria-label='Read E2E transport recording'
        onClick={() => refresh((value) => value + 1)}
      />
      <input
        readOnly
        aria-label='E2E transport recording'
        value={JSON.stringify(readDistributionTransport())}
      />
    </div>
  );
}
