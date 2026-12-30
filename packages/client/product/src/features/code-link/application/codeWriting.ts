/**
 * Whether Crystal may change the source of a project, by itself or through an
 * agent it starts. Only a development build may: the released app reads and
 * compares, and says what to change and where. Everything that writes, or
 * offers to, asks here; the project's own `.crystal/` files are not its source.
 */
export const WRITES_CODE: boolean = import.meta.env.DEV;
