import {
  SUITE_NAMES,
  type SpecSelection,
  type SuiteName,
} from "../config/suites.ts";

export interface E2ECliOptions {
  readonly target: "web" | "macos";
  readonly selection: SpecSelection;
  readonly grep?: string;
  readonly build: boolean;
  readonly profile:
    | Readonly<{ mode: "auto" }>
    | Readonly<{
        mode: "forced";
        id: "macos-embedded" | "macos-mac2";
      }>;
}

export function e2eCliUsage(target: E2ECliOptions["target"]): string {
  if (target === "web") {
    return "pnpm e2e:web [-- --suite <name> | --spec <path>] [--grep <pattern>] [--no-build]";
  }
  return "pnpm e2e:macos [-- --suite <name> | --spec <path>] [--grep <pattern>] [--no-build] [--profile <embedded|mac2>]";
}

export class E2ECliError extends Error {
  readonly target: E2ECliOptions["target"];
  readonly usage: string;
  readonly reason: string;

  constructor(target: E2ECliOptions["target"], reason: string) {
    const usage = e2eCliUsage(target);
    super(`${reason}\n\nUsage: ${usage}`);
    this.name = "E2ECliError";
    this.target = target;
    this.usage = usage;
    this.reason = reason;
  }
}

type SingleUseOption =
  | "--suite"
  | "--spec"
  | "--grep"
  | "--no-build"
  | "--profile";

function fail(target: E2ECliOptions["target"], reason: string): never {
  throw new E2ECliError(target, reason);
}

function isSuiteName(value: string): value is SuiteName {
  return (SUITE_NAMES as readonly string[]).includes(value);
}

function requireSeparateValue(
  target: E2ECliOptions["target"],
  args: readonly string[],
  index: number,
  option: Exclude<SingleUseOption, "--no-build">,
): string {
  const value = args[index + 1];
  if (value === undefined || value.startsWith("-")) {
    fail(target, `${option} requires one separate value`);
  }
  return value;
}

function assertSafeSpecPath(
  target: E2ECliOptions["target"],
  path: string,
): void {
  const segments = path.split("/");
  if (
    path.trim() !== path ||
    segments[0] !== "specs" ||
    segments.length < 2 ||
    segments.some(
      (segment) =>
        segment.length === 0 ||
        segment === "." ||
        segment === ".." ||
        segment.includes("\\") ||
        segment.includes("\0"),
    )
  ) {
    fail(
      target,
      `Unsafe --spec path ${JSON.stringify(path)}; paths must be relative files under "specs/" with no traversal or escape segments`,
    );
  }
}

export function parseE2ECliOptions(
  target: E2ECliOptions["target"],
  argv: readonly string[],
): E2ECliOptions {
  const args = argv[0] === "--" ? argv.slice(1) : argv;
  if (args.includes("--")) {
    fail(
      target,
      'The pnpm forwarding separator "--" is allowed only once and only as the leading argument',
    );
  }

  const seen = new Set<SingleUseOption>();
  let selection: SpecSelection = { kind: "suite", name: "full" };
  let hasSelection = false;
  let grep: string | undefined;
  let build = true;
  let profile: E2ECliOptions["profile"] = { mode: "auto" };

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === undefined) break;

    if (
      argument !== "--suite" &&
      argument !== "--spec" &&
      argument !== "--grep" &&
      argument !== "--no-build" &&
      argument !== "--profile"
    ) {
      if (argument.startsWith("-")) {
        fail(target, `Unknown option ${JSON.stringify(argument)}`);
      }
      fail(
        target,
        `Unexpected positional argument ${JSON.stringify(argument)}`,
      );
    }

    if (seen.has(argument)) {
      fail(target, `${argument} may be provided only once`);
    }
    seen.add(argument);

    switch (argument) {
      case "--suite": {
        const name = requireSeparateValue(target, args, index, argument);
        if (!isSuiteName(name)) {
          fail(
            target,
            `Unknown E2E suite ${JSON.stringify(name)}. Known suites: ${SUITE_NAMES.map((suite) => JSON.stringify(suite)).join(", ")}`,
          );
        }
        if (hasSelection) {
          fail(target, "--suite and --spec cannot be combined");
        }
        selection = { kind: "suite", name };
        hasSelection = true;
        index += 1;
        break;
      }
      case "--spec": {
        const path = requireSeparateValue(target, args, index, argument);
        assertSafeSpecPath(target, path);
        if (hasSelection) {
          fail(target, "--suite and --spec cannot be combined");
        }
        selection = { kind: "spec", path };
        hasSelection = true;
        index += 1;
        break;
      }
      case "--grep": {
        const pattern = requireSeparateValue(target, args, index, argument);
        if (pattern.trim().length === 0) {
          fail(target, "--grep pattern cannot be blank");
        }
        grep = pattern;
        index += 1;
        break;
      }
      case "--no-build":
        build = false;
        break;
      case "--profile": {
        if (target === "web") {
          fail(target, "--profile is available only for the macOS E2E command");
        }
        const value = requireSeparateValue(target, args, index, argument);
        if (value !== "embedded" && value !== "mac2") {
          fail(
            target,
            `Unknown --profile value ${JSON.stringify(value)}. Expected "embedded" or "mac2"`,
          );
        }
        profile = {
          mode: "forced",
          id: value === "embedded" ? "macos-embedded" : "macos-mac2",
        };
        index += 1;
        break;
      }
    }
  }

  return {
    target,
    selection,
    ...(grep === undefined ? {} : { grep }),
    build,
    profile,
  };
}
