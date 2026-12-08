export declare const testTimeouts: {
  readonly testTimeout: number;
  readonly hookTimeout: number;
};
export declare const excludeVendor: string[];
export declare const typecheckOnlyTests: {
  readonly exclude: string[];
  readonly typecheck: { readonly enabled: true; readonly include: string[] };
};
