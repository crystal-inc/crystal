import { z } from 'zod';

const positiveInteger = z.string().regex(/^[1-9]\d*$/u);
const identitySchema = z.object({
  buildId: positiveInteger,
  nightlyNumber: positiveInteger
    .transform(Number)
    .pipe(z.number().int().positive()),
  buildNumber: positiveInteger
    .transform(Number)
    .pipe(z.number().int().positive().max(999999)),
  buildDate: z
    .string()
    .regex(/^\d{8}$/u)
    .refine(
      (date) =>
        z.iso
          .date()
          .safeParse(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}`)
          .success,
    ),
  decisionPublicKey: z.string().refine((key) => {
    const bytes = Buffer.from(key, 'base64');
    return bytes.length === 32 && bytes.toString('base64') === key;
  }),
});

/** An unconfigured local/test build keeps the original stable-only updater. */
export function decisionIdentity(
  env: Readonly<Record<string, string | undefined>>,
) {
  const identity = {
    buildId: env.CRYSTAL_RELEASE_BUILD_ID,
    nightlyNumber: env.CRYSTAL_RELEASE_NIGHTLY_NUMBER,
    buildNumber: env.CRYSTAL_RELEASE_BUILD_NUMBER,
    buildDate: env.CRYSTAL_RELEASE_BUILD_DATE,
    decisionPublicKey: env.CRYSTAL_RELEASE_DECISION_PUBLIC_KEY,
  };
  if (
    Object.values(identity).every(
      (value) => value === undefined || value === '',
    )
  )
    return undefined;
  return identitySchema.parse(identity);
}

/** Keep the macOS build string increasing past legacy 1.x.y, independent of the public version. */
export function macosBuildVersion(sequence: number) {
  return `${2 + Math.floor(sequence / 10000)}.${Math.floor(sequence / 100) % 100}.${sequence % 100}`;
}
