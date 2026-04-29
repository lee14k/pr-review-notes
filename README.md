# PR Review Notes

Personal VS Code extension for jotting private per-line notes while reviewing PRs with the GitHub Pull Requests extension. Notes live in `~/.pr-notes/<owner>__<repo>__<number>.json`.

## Develop

- `npm install`
- `npm run watch` (or use VS Code's "Run Extension" launch config)
- `F5` in VS Code to launch a development extension host.

## Test

- `npm run test:unit` — fast Mocha tests for pure logic.
- `npm run test:integration` — full extension-host tests via `@vscode/test-cli`.
- `npm test` — both.
