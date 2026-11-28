# Contributing

Bugs, questions and ideas go to the [issue tracker](https://github.com/mismi/sqlite-mcp-server/issues).
One issue per problem is easier to answer than a list: say which tool or endpoint you called, what you
expected, what happened, and if you can, reproduce it against the demo database (`bun run seed`)
rather than your own file.

A security problem does not belong in an issue. [SECURITY.md](SECURITY.md) describes the private
channel, what is in scope, and what is accepted by design.

## Sending a change

1. Fork, and keep one branch per change.
2. Build and test it locally (below). A change without its test is not merged.
3. Open a pull request against `main` and keep the branch up to date: `main` requires a branch that
   is up to date with it, so a stale branch cannot merge even with every check green.
4. Merges are squash merges, so the pull request title becomes the commit subject. Write it in the
   imperative, the way the history reads: "Fail the release when the tarball loses its policy".
5. A user-visible change adds a line to the `Unreleased` section of [CHANGELOG.md](CHANGELOG.md),
   under Added, Changed, Fixed or Security.

## What a pull request has to pass

Eleven status checks, all of them required on `main`: `actionlint`, the eight-cell matrix (Node
22.16, 22.18 and 24, plus Bun, on Linux and Windows), `gitleaks` over the whole history, and
`dependency-review`, which fails on a dependency diff carrying a `high` or `critical` advisory. A
repository ruleset also blocks the merge while CodeQL reports an alert of `medium` or higher.

There is deliberately **no required approving review**: this repository has a single maintainer, and
GitHub does not let anyone approve their own pull request, so the setting would block every merge
without adding a reader. The gate is the checks above — and every pull request is still read before
it is merged, since the missing setting is not permission to merge unread. [SECURITY.md](SECURITY.md)
records the decision and what would reverse it.

## Building and testing

```bash
bun install --frozen-lockfile
bun run build          # type-checks src/ and scripts/, then compiles src/ to dist/
bun run test           # the unit suite
bun run coverage:unit  # the same suite, with the per-file floors
```

`bun run smoke` drives every tool over stdio and then the HTTP endpoint, and `bun run evals` replays
the eleven evaluation questions; both run in every CI cell. `bun run coverage:e2e` needs a `node` on
`PATH`, and its floors only run on Linux, where the HTTP child receives `SIGTERM` and flushes its V8
dump — on Windows it writes the report and skips the check. The README's *Development* section
explains why there are two coverage reports and what each one measures.

The test and seed commands are Bun-only (`bun:test`, and the seed script imports `src/` directly);
the built server itself runs on Node.js 22.16+ or Bun 1.2+.

## Style

Documentation and commit messages are in English. Match the surrounding code: the SQL guards and the
tool renderings carry comments that say *why* a rule exists rather than what the line does, and that
is worth keeping when you touch them. Workflow actions stay pinned by 40-character SHA with a
`# vX.Y.Z` comment, because Dependabot depends on that exact form to bump them.
