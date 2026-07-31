// `base` is the pure-TS variant, matching @repo/shared's siblings (engine,
// renderer, workspace). The package is framework-agnostic by design; `react` is
// an OPTIONAL peer behind the `./react` subpath, so the React plugin set that
// `react-internal` layers on is not the right fit for the package as a whole.
//
// Known gap: nothing here enables `eslint-plugin-react-hooks`, so the five hooks
// under src/react/ are not hook-linted the way every other React file in the
// repo is. Turning it on for `src/react/**` reports two real findings
// (a ref written during render in useHoverIntent, a misplaced exhaustive-deps
// directive in useMountEffect); both are behavioural fixes to shipped hooks and
// are deliberately not bundled into the commit that first wired up linting.
export { config as default } from '@repo/eslint-config/base';
