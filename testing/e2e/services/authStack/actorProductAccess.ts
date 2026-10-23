import {
  productAccessSchema,
  type ProductAccess,
} from '@repo/api-contracts/product-access';
import {
  DISTRIBUTION_ORIGIN_ENV,
  DISTRIBUTION_KEY_ENV,
} from './distributionControl.ts';
/** Existing cloud/team journeys explicitly provision Full through the owned
 * operator. The real registration default remains Local. */
export async function grantFullE2EActor(
  input: ProductAccess,
  control: { origin?: string; key?: string; fetch?: typeof fetch } = {},
): Promise<ProductAccess> {
  const access = productAccessSchema.parse(input);
  if (access.edition === 'full') return access;
  const origin = control.origin ?? process.env[DISTRIBUTION_ORIGIN_ENV],
    key = control.key ?? process.env[DISTRIBUTION_KEY_ENV];
  if (!origin || !key || !/^[a-f0-9]{64}$/.test(key))
    throw Error('An owned test operator is required');
  const url = new URL(origin);
  if (
    url.protocol !== 'http:' ||
    url.hostname !== '127.0.0.1' ||
    !url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  )
    throw Error('An owned test operator is required');
  const response = await (control.fetch ?? fetch)(`${url.origin}/access`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      userId: access.userId,
      edition: 'full',
      revision: access.revision,
    }),
  });
  if (!response.ok) throw Error(`Owned actor grant HTTP ${response.status}`);
  const result = productAccessSchema.parse(await response.json());
  if (
    result.userId !== access.userId ||
    result.edition !== 'full' ||
    BigInt(result.revision) <= BigInt(access.revision)
  )
    throw Error('Actor grant principal or revision mismatch');
  return result;
}
