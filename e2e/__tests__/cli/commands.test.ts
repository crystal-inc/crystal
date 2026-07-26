import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";

import {
  compileE2ECommandPlan,
  compileE2EOrchestrationPlan,
  requireE2EArtifact,
  requireNpmExecPath,
  type ChildCommand,
} from "../../cli/commands.ts";
import { e2eRoot, repoRoot } from "../../config/createWdioConfig.ts";
import {
  packagedAppPath,
  webAppArtifactPath,
  MACOS_TARGET,
} from "../../harness/core/runtime/target.ts";
import { parseE2ECliOptions } from "../../cli/options.ts";

const NPM_EXEC_PATH = "/tools/corepack/pnpm.cjs";
const WDIO_CLI = resolve(e2eRoot, "node_modules/@wdio/cli/bin/wdio.js");

function artifactStat(kind: "file" | "directory") {
  return {
    isFile: () => kind === "file",
    isDirectory: () => kind === "directory",
  };
}

function fileSystemError(code: "ENOENT" | "ENOTDIR") {
  return Object.assign(new Error(`filesystem ${code}`), { code });
}

function compile(target: "web" | "macos", args: readonly string[] = []) {
  return compileE2ECommandPlan(parseE2ECliOptions(target, args), {
    env: { npm_execpath: NPM_EXEC_PATH },
  });
}

function expectedBuild(target: "web" | "macos"): ChildCommand {
  return {
    label: `Build ${target} E2E artifact`,
    executable: process.execPath,
    args: [
      NPM_EXEC_PATH,
      "run",
      target === "web" ? "e2e:build:web" : "e2e:build:macos",
    ],
    cwd: repoRoot,
  };
}

function expectedRunner(
  profile: "web-chromium" | "macos-embedded" | "macos-mac2",
  config: "web.ts" | "macosEmbedded.ts" | "macos.ts",
  selectionArgs: readonly string[],
  scope: "owned" | "eligible",
): ChildCommand {
  return {
    label: `Run ${profile}`,
    executable: process.execPath,
    args: [
      WDIO_CLI,
      "run",
      `config/targets/${config}`,
      ...selectionArgs,
      "--glaze-profile-scope",
      scope,
    ],
    cwd: e2eRoot,
  };
}

test("web default compiles one build and one full-suite WDIO runner", () => {
  assert.deepEqual(compile("web"), {
    build: expectedBuild("web"),
    runners: [
      expectedRunner("web-chromium", "web.ts", ["--suite", "full"], "owned"),
    ],
  });
});

test("macOS creation compiles one build and only the non-empty Embedded partition", () => {
  assert.deepEqual(compile("macos", ["--suite", "creation"]), {
    build: expectedBuild("macos"),
    runners: [
      expectedRunner(
        "macos-embedded",
        "macosEmbedded.ts",
        ["--suite", "creation"],
        "owned",
      ),
    ],
  });
});

test("orchestration metadata retains every ordered profile and pairs empty partitions with no command", () => {
  const options = parseE2ECliOptions("macos", ["--suite", "creation"]);
  const plan = compileE2EOrchestrationPlan(options, {
    env: { npm_execpath: NPM_EXEC_PATH },
  });

  assert.deepEqual(plan.profiles, [
    {
      profileId: "macos-embedded",
      command: expectedRunner(
        "macos-embedded",
        "macosEmbedded.ts",
        ["--suite", "creation"],
        "owned",
      ),
    },
    { profileId: "macos-mac2" },
  ]);
  assert.deepEqual(
    plan.runners,
    plan.profiles.flatMap(({ command }) =>
      command === undefined ? [] : [command],
    ),
  );
});

test("macOS full compiles Embedded before Mac2", () => {
  const plan = compile("macos");

  assert.deepEqual(plan.build, expectedBuild("macos"));
  assert.deepEqual(plan.runners, [
    expectedRunner(
      "macos-embedded",
      "macosEmbedded.ts",
      ["--suite", "full"],
      "owned",
    ),
    expectedRunner("macos-mac2", "macos.ts", ["--suite", "full"], "owned"),
  ]);
});

test("a forced Mac2 selection compiles exactly one eligible-scope runner", () => {
  assert.deepEqual(compile("macos", ["--profile", "mac2"]), {
    build: expectedBuild("macos"),
    runners: [
      expectedRunner("macos-mac2", "macos.ts", ["--suite", "full"], "eligible"),
    ],
  });
});

test("spec and grep selections become safe WDIO argv entries", () => {
  const plan = compile("web", [
    "--spec",
    "specs/editor/selection.e2e.ts",
    "--grep",
    "selects with keyboard",
  ]);

  assert.deepEqual(plan.runners, [
    expectedRunner(
      "web-chromium",
      "web.ts",
      [
        "--spec",
        "specs/editor/selection.e2e.ts",
        "--mochaOpts.grep",
        "selects with keyboard",
      ],
      "owned",
    ),
  ]);
});

test("--no-build omits only the build command", () => {
  const ordinary = compile("macos", ["--suite", "creation"]);
  const withoutBuild = compile("macos", ["--suite", "creation", "--no-build"]);

  assert.equal(withoutBuild.build, undefined);
  assert.deepEqual(withoutBuild.runners, ordinary.runners);
});

test("builds invoke pnpm.cjs through Node and require npm_execpath", () => {
  assert.equal(
    requireNpmExecPath({ npm_execpath: NPM_EXEC_PATH }),
    NPM_EXEC_PATH,
  );
  assert.throws(
    () =>
      compileE2ECommandPlan(parseE2ECliOptions("web", []), {
        env: {},
      }),
    /npm_execpath.*pnpm/i,
  );
});

test("artifact validation requires the reusable web artifact to be a regular file", () => {
  const path = webAppArtifactPath();

  assert.throws(
    () =>
      requireE2EArtifact("web", {
        stat: () => artifactStat("directory"),
      }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, new RegExp(path.replaceAll(".", "\\.")));
      assert.match(error.message, /regular file/);
      assert.match(error.message, /pnpm e2e:build:web/);
      return true;
    },
  );
  assert.equal(
    requireE2EArtifact("web", {
      stat: (candidate) => {
        assert.equal(candidate, path);
        return artifactStat("file");
      },
    }),
    path,
  );
});

test("artifact validation requires the canonical debug macOS app to be a directory bundle", () => {
  const path = packagedAppPath(MACOS_TARGET, { mode: "debug" });

  assert.throws(
    () =>
      requireE2EArtifact("macos", {
        stat: () => artifactStat("file"),
      }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, new RegExp(path.replaceAll(".", "\\.")));
      assert.match(error.message, /directory bundle/);
      assert.match(error.message, /pnpm e2e:build:macos/);
      return true;
    },
  );
  assert.equal(
    requireE2EArtifact("macos", {
      stat: (candidate) => {
        assert.equal(candidate, path);
        return artifactStat("directory");
      },
    }),
    path,
  );
});

test("artifact validation gives exact actionable errors for both missing path forms", () => {
  for (const [target, code, path, build] of [
    ["web", "ENOENT", webAppArtifactPath(), "pnpm e2e:build:web"],
    [
      "macos",
      "ENOTDIR",
      packagedAppPath(MACOS_TARGET, { mode: "debug" }),
      "pnpm e2e:build:macos",
    ],
  ] as const) {
    assert.throws(
      () =>
        requireE2EArtifact(target, {
          stat: () => {
            throw fileSystemError(code);
          },
        }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, new RegExp(path.replaceAll(".", "\\.")));
        assert.match(error.message, /not found/);
        assert.ok(error.message.includes(build));
        return true;
      },
    );
  }
});
