// React 19 act() requires this flag to be set in test environments.
// See: https://react.dev/reference/react/act#act
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
