# Contributing to Crystal

Thanks for your interest in Crystal. Bug reports, bug fixes and ideas are all
welcome.

Please read the [Code of Conduct](CODE_OF_CONDUCT.md) before you post.
Security issues go through [`SECURITY.md`](SECURITY.md), not the issue
tracker.

## Issues

- **Bug reports** need the steps to reproduce, the Crystal version and what you
  expected instead. A file that shows the problem helps most.
  Reports we cannot reproduce may be closed.
- **Ideas and feature requests** describe the problem you are trying to solve,
  not only the solution. We read every one, and they shape what we build.

## Pull requests

The changes most likely to be accepted:

- Bug fixes
- Fixes to tests, documentation and error messages
- Performance improvements, with numbers before and after

Every pull request links an existing issue (`Fixes #123`). For a bug, open the
issue first, then the pull request that fixes it. If you want to work on an
issue someone else opened, comment on it first so nobody else picks it up.

We do not accept pull requests that:

- **add features or change how the product behaves.** We design new features
  ourselves, so a feature pull request will be closed, however good it is.
  Open an idea issue instead.
- refactor, rewrite or reformat code beyond what a fix needs;
- add dependencies, integrations or branding changes nobody agreed to in an
  issue.

If you are not sure whether something is a fix or a feature, ask in the issue
before you write code.

A maintainer may close a pull request that does not follow these rules, has no
linked issue or has been waiting on its author for a month. If one was closed
by mistake, say so on the pull request.

### Maintainer takeover

A maintainer may finish your pull request themselves, for example when it is
nearly done and landing it is faster than another review round. They say so
in a comment. From then on, do not push to the branch; comment on the pull
request instead. You keep the credit for the change.

## Writing the pull request

The description is the first thing a reviewer reads, so it follows the
[template](pull_request_template.md):

- **Issue**: the issue it fixes.
- **Problem**: what was broken and how to see it.
- **Change**: what you changed and why that fixes it.
- **Verification**: the commands you ran and what you checked by hand. "Tests
  pass" alone is not enough. Add a before and after screenshot for a visible
  change.

Keep pull requests small and write the description yourself, briefly. If you
cannot explain the change in a few lines per section, it is probably too big.
If an AI agent wrote part of the change, say so; you are still responsible for
understanding and testing all of it.

Write the title as a [Conventional Commit](https://www.conventionalcommits.org/),
for example `fix(renderer): keep the hover outline on rotated frames`. Pull
requests are squash-merged, so the title becomes the commit.

## Setting up

[docs/development.md](../docs/development.md) explains how to install
dependencies and which parts of the repository you can build and run on your
own; its Status section says what still needs services that are not public. Each package's `README.md`
explains its architecture and lists its own commands.

Change dependencies with `pnpm add` or `pnpm update`. When you run
`pnpm install`, never add `--no-frozen-lockfile`.

Before you open a pull request, run the tests, type checks and linting for the
packages you touched, and add or update a test that fails without your fix.

## Contributor License Agreement

Before your first pull request can be merged, you sign our
[Contributor License Agreement](CLA.md) once.

## Code you did not write

If a pull request includes code or other material you did not write yourself,
say so in the pull request and name its source and its licence.

## Licence

Crystal is licensed under [AGPL-3.0](../LICENSE). A package with a `LICENSE`
file of its own is licensed under that file instead.
