import { pathToFileURL } from "node:url";

export function isTask6CliEntrypoint(importMetaUrl, argv = process.argv) {
  return typeof argv?.[1] === "string" &&
    importMetaUrl === pathToFileURL(argv[1]).href;
}

export function runTask6CliIfMain(importMetaUrl, run, argv = process.argv) {
  if (!isTask6CliEntrypoint(importMetaUrl, argv)) return false;
  process.exitCode = run(argv[2], argv[3]);
  return true;
}
