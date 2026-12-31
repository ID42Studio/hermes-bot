# Contributing

Thanks for helping with Hermes Bot. The license is MIT.

## Commits

Use [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/).

```
type(scope): imperative subject
```

- Types: `feat`, `fix`, `chore`, `docs`, `refactor`, `test`, `build`, `ci`, `perf`, `style`.
- The subject is imperative English, 72 characters or fewer, and has no trailing period.
- Leave a blank line, then a short body when the subject is not enough.
- Do not add `Co-authored-by` trailers.

A `commit-msg` hook runs commitlint. Install it with `npm install` (the `prepare` script wires simple-git-hooks).

## Branches

Name feature branches `<your-name>/<short-topic>`. Open the pull request against `main`.

## Checks

```bash
npm install
npm run typecheck
npm run lint
npm run format:check
npm test
cargo fmt --check --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
```

The browser preview talks only to the mock gateway. Sign in with user `demo` and password `demo`.

UI strings belong in `src/i18n/en.ts`. Add the same key to every other catalog in `src/i18n/`: `pt-BR.ts`, `es.ts`, `fr.ts`, `de.ts`, `ru.ts`, `ja.ts`, `zh-CN.ts` and `zh-TW.ts`. The typecheck fails when one is missing. English is the source catalog and the fallback.
