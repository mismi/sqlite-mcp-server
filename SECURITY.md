# Security policy

## Supported versions

| Version | Supported |
|---|---|
| `1.1.x` | yes |
| `< 1.1` | no |

`v1.0.0` is tagged, and `v1.1.0` is the current version on `main`. Fixes land on `main`, which is the
only branch that receives them, and reach users through a version tag.

The package is **not published on npm yet**: the name it will be published under is
`@mismi/sqlite-mcp-server`, and until that first publication a version tag is a point in this
repository's history, not an installable release. The supported runtimes are Node.js 22.16+ and Bun
1.2+.

## Merge gate

`main` requires eleven status checks on an up-to-date branch, and the rule applies to admins too. A
repository ruleset blocks the merge while CodeQL reports a security alert of `medium` or higher, and
another ruleset lets only an admin create a `v*` tag, so a release tag cannot come from a lower role;
publishing then waits on the `npm` environment.

What is deliberately **not** required is an approving review. This repository has a single
maintainer, and GitHub does not let anyone approve their own pull request: a required approval would
block every merge, including the maintainer's own, without adding a second reader.

Four OpenSSF Scorecard findings follow from those choices. They are dismissed as accepted rather
than left open without an explanation, because none of them can be closed without giving up
something worth more than the point it costs.

| Finding | Score | Why it stays |
|---|---|---|
| `Code-Review` | 0 | No changeset carries an outside approval. The only thing that would move it is a second maintainer with write access. |
| `Branch-Protection` | 3 / 10 | The first tier is fully earned: force pushes and deletions blocked, admins included, eleven required checks on an up-to-date branch. The next three points need a required approval count above zero, which is exactly the approval a solo repository cannot give — and a pull-request rule that requires no approver earns nothing. |
| `Maintained` | 0 | The repository is younger than the 90 days the check measures. It resolves with the calendar and needs no action. |
| `Pinned-Dependencies` | 8 / 10 | The single warning is the `npm install` in `publish.yml`, which installs the tarball packed two steps earlier in the same job: a local artefact, not a registry range. Scorecard counts only `npm ci` or a `git+…#<sha>` URL as pinned, and `npm ci` needs a lockfile that only the flagged command can produce. The alternative is dropping the consumer smoke test, which is what catches a missing `files` entry, a broken `bin` or a version the packed binary does not report. |

Accepting these is a statement about a solo project, not a claim that review is unnecessary: the day
a second maintainer joins, requiring one approval becomes the right setting, and all four are worth
re-reading then.

## Reporting a vulnerability

Use GitHub's private vulnerability reporting:
<https://github.com/mismi/sqlite-mcp-server/security/advisories/new>. Please do not open a public
issue for a security problem.

A useful report names the commit you tested, the exact tool call or HTTP request, what happens, and
what you expected instead. A reproduction against the demo database (`bun run seed`) is ideal,
because it removes everything specific to your own database.

## Scope

In scope:

- a way to make `sqlite_query` write, or to reach a statement outside `SELECT`/`WITH`/`VALUES`
  through SQL the guard accepts (comments, CTEs, `PRAGMA`, `ATTACH`, multiple statements);
- a way to reach files outside the database, or to execute SQL that the schema validation should
  have rejected as an identifier;
- a way past the HTTP transport's `Host`/`Origin` checks (DNS rebinding), or a request that reaches
  `/mcp` with a hostname other than `127.0.0.1`, `localhost` or `[::1]`;
- credentials or tokens committed to the repository, or written to logs.

Out of scope, by design:

- `sqlite_execute` running `INSERT`/`UPDATE`/`DELETE`/DDL: that is the tool's purpose, and the hints
  say so;
- the lack of authentication on `/mcp`. The server binds `127.0.0.1` only and authenticates
  nothing; exposing it to a network requires a reverse proxy that adds authentication;
- denial of service from a query you chose to run against your own database;
- the demo data in `data/demo.db`, which is public sample content.

## Secrets

The server itself needs no credentials. The optional model-driven evaluations read `EVAL_API_KEY`
and `EVAL_MODEL` from the environment only, never write them to disk and never log them. The
repository holds no environment files, and secret scanning with push protection is enabled on it, so
a token accidentally added to a commit is blocked before it reaches the branch.
