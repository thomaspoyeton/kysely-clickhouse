# kysely-clickhouse

A ClickHouse dialect for Kysely, published on npm as `kysely-clickhouse`. It talks to
the ClickHouse HTTP interface with `fetch` and has no runtime dependency besides its peer, Kysely.

## Layout

| Folder | Content |
| --- | --- |
| `src/compiler` | The query compiler: ClickHouse SQL, typed placeholders, refused features |
| `src/connection` | The driver and the HTTP connection: endpoint, request body, streaming |
| `src/params` | Type inference and the encoding of values, as parameters or literals |
| `src/results` | The decoding of rows and the naming of joined columns |
| `src/ddl` | The helpers for DDL: `ch` types, engines, column types |
| `tests` | Unit tests of the compiler, and integration tests against ClickHouse |
| `scripts` | Repository tooling, such as the commit message check |

`src/index.ts` is the public API. Everything it does not export is internal and may change.

## Code

- Imports are relative and end in `.ts`. The build rewrites them to `.js`.
- The code runs on any runtime with `fetch`. Use web APIs only: no `Buffer`, `process` or `Bun` in `src`.
- No comments in code. Express intent through names and types.
- Separate statements with blank lines: after the imports, around a statement of several lines,
  before a `return` or a `throw`, and between declarations and other statements.
- A refused feature throws an error that names the alternative.

## Tests

Integration tests need ClickHouse: `cp .env.example .env`, `bun run services:up`, then
`bun run test`. Each test file creates its own database and drops it at the end.

## Dependencies

- Pin exact versions. `bunfig.toml` refuses releases younger than three days.
- Widen the peer range of `kysely` by hand, once the tests pass on the new version.

## Checks

`bun run check:ci`, `bun run check:unused`, `bun run check-types`, `bun run check:package` and
`bun run test` must pass. Commit messages and pull request titles follow Conventional Commits,
because release-please reads them to version and publish the package. Until 1.0.0, a breaking
change bumps the minor version, like a `feat`, and a `fix` bumps the patch version.
