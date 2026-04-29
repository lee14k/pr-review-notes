# PR Review Notes — Design

A personal VS Code extension that gives the user a private, per-line scratchpad alongside the GitHub Pull Requests extension. Notes persist per-PR forever, are stored locally as JSON, and exist purely for the user's own review workflow — they are never published to GitHub.

## Goals

- Flag specific lines or ranges in a PR diff with private notes the user can come back to.
- Surface those flags both in-context (gutter icons in the editor) and as a checklist (sidebar tree).
- Track which notes are still open and which the user has worked through (done state).
- Recover gracefully when a PR is updated and noted lines move or disappear.

## Non-goals

- Tags, priorities, or categories on notes.
- Markdown rendering or rich-text editing.
- Multi-PR sidebar view; the panel always reflects the single active PR.
- Sync, sharing, or any multi-user surface — including auto-archive on PR close (manual command only).
- Note threading, replies, or structured discussion.
- Custom color themes for the gutter icons.
- A webview-based editor; native VS Code input is enough.

## User workflow

1. The user checks out a PR with the GitHub Pull Requests extension. Our sidebar swaps to that PR's notes automatically.
2. While reading the diff, the user puts the cursor on a line (or selects a range) and adds a note via `Cmd+Alt+N`, the right-click menu, or the command palette. A native VS Code input box opens; they type, hit Enter, the note is saved.
3. A gutter icon appears on the noted line. Hovering the line reveals the note text.
4. The sidebar tree (activity bar entry "PR Notes") lists every note for the active PR, grouped by file. Clicking a note jumps to the line.
5. As the user works through their list, they mark notes done from the sidebar. Done notes hide by default (toggleable) and grey out when shown.
6. If the PR is force-pushed and a note's anchor line is gone, the note moves to an "Orphaned" section in the sidebar where the user can re-anchor or delete it.

## Architecture

The extension is a standard `yo code` TypeScript scaffold with three internal modules:

- **`prContext`** — determines the active PR. Calls `vscode.extensions.getExtension('GitHub.vscode-pull-request-github')` and reads its exported API to learn the active PR's `owner`, `repo`, and `number`. Subscribes to that extension's change events so the sidebar swaps when the user switches PRs. Falls back to git-derived inference (current branch's upstream) if the GitHub extension is unavailable. Emits a `prChanged` event consumed by the other modules.
- **`noteStore`** — owns the JSON files under `~/.pr-notes/`. Provides CRUD for notes scoped to a PR, plus the anchor re-resolution algorithm (see "Drift handling" below). Holds an in-memory cache of the active PR's notes; writes through to disk on every mutation.
- **`ui`** — the user-visible surface: a `TreeDataProvider` for the sidebar, `TextEditorDecorationType`s for the gutter icons, hover providers, and the input/edit/delete flows. Reacts to `prChanged` and to `noteStore` mutations.

There is no webview, no language server, no DB. Disk format is human-readable JSON.

## Storage layout

```
~/.pr-notes/
├── anthropics__claude-code__1234.json
├── anthropics__claude-code__1240.json
├── cleverbenefits__infinity__9876.json
└── archive/
    └── (files moved here by prNotes.archiveMerged)
```

Filenames use `<owner>__<repo>__<number>.json`. Double-underscore separators avoid collision with characters that could legally appear in repo names.

## Data model

One JSON file per PR, shaped as:

```json
{
  "pr": {
    "owner": "anthropics",
    "repo": "claude-code",
    "number": 1234,
    "title": "fix-login-redirect"
  },
  "schemaVersion": 1,
  "notes": [
    {
      "id": "8a3f...",
      "filePath": "src/auth/handler.ts",
      "lineStart": 42,
      "lineEnd": 42,
      "anchorSnippet": "  if (session?.expired) {",
      "text": "Check if this branch is reachable",
      "done": false,
      "orphaned": false,
      "createdAt": "2026-04-29T14:21:00Z",
      "updatedAt": "2026-04-29T14:21:00Z"
    }
  ]
}
```

Field semantics:

- `id` — UUID, stable identity across line shifts.
- `filePath` — path relative to the repository root.
- `lineStart` / `lineEnd` — 1-indexed, current best-known anchor. Updated as drift handling relocates the note.
- `anchorSnippet` — `trim()`ed text of `lineStart` *at note creation time*. The drift-recovery key. Range notes anchor on `lineStart`'s snippet only.
- `text` — the note content. Plain text.
- `done` — boolean. False on creation; user toggles.
- `orphaned` — boolean. True when drift handling cannot relocate the anchor.
- `createdAt` / `updatedAt` — ISO 8601 UTC timestamps.
- `schemaVersion` (file-level) — set to `1` initially; supports future migrations.

## Drift handling

When a file with notes opens, or when the active PR's data refreshes, run this for each note in the file:

1. Read the current line at `lineStart`. If `trim()` matches `anchorSnippet`, the anchor is valid; do nothing.
2. Otherwise, scan ±20 lines around `lineStart` for an exact-trimmed match. Exactly one match → update `lineStart`/`lineEnd` accordingly and persist.
3. If 0 or >1 matches in the local window, scan the full file. Exactly one match → relocate. 0 or >1 → mark `orphaned: true`.
4. If the file no longer exists in the working tree → mark `orphaned: true`.

`±20` is a tunable constant. Range notes shift `lineEnd` by the same delta as `lineStart`.

## UI

### Gutter icons

A small filled circle in the gutter on any line containing a note. Three states:

- **Filled** — open note.
- **Hollow / greyed** — done.
- **Warning triangle** — orphaned.

Hover on the line shows a standard VS Code hover with the note text and state. Clicking the icon opens the note for edit/delete/toggle-done via a quick-pick menu.

### Sidebar tree

Activity bar gets a "PR Notes" icon. The panel shows:

```
PR #1234 — fix-login-redirect
├─ src/auth/handler.ts (3)
│   ├─ ☐ L42  Check if this branch is reachable
│   ├─ ☑ L88  Confirmed — flow is correct
│   └─ ☐ L120 Why is this synchronous?
├─ src/auth/session.ts (1)
│   └─ ☐ L15  Possible race with cleanup task
└─ Orphaned (1)
    └─ ⚠ L? in src/old.ts — "Verify this is dead"
```

- Click a note → opens the file at the line.
- Right-click a note → Mark done / Delete / Edit.
- Header has a "Show done" toggle. Off by default; done notes hide. The file's `(N)` count includes done notes regardless.
- Empty states: "No PR detected" when `prContext` has no active PR, or "No notes yet — `Cmd+Alt+N` on a line" when the active PR has no notes.

### Add / edit flow

A native VS Code `showInputBox`. For an add, the box is empty. For an edit, it's prefilled with the existing text. Submit (`Enter`) saves; clearing the box and submitting deletes (with a confirmation prompt). Escape cancels.

### Orphaned notes

Notes with `orphaned: true` collapse into an "Orphaned" sidebar section. Available actions:

- **Re-anchor** — places the cursor in the editor; user moves to the right line; running the action again anchors the note to the cursor's current line. The new line's text becomes the new `anchorSnippet`.
- **Delete**.
- (Implicit: do nothing — orphaned notes don't otherwise interrupt the user.)

## Commands

| Command ID | Default keybinding | Description |
|---|---|---|
| `prNotes.add` | `Cmd+Alt+N` | Add a note at the cursor or selection. |
| `prNotes.edit` | — | Edit the focused note (sidebar or gutter target). |
| `prNotes.toggleDone` | — | Flip the focused note's done state. |
| `prNotes.delete` | — | Delete the focused note (with confirmation). |
| `prNotes.reanchor` | — | Re-anchor an orphaned note to the current cursor line. |
| `prNotes.openSidebar` | — | Focus the PR Notes activity-bar panel. |
| `prNotes.archiveMerged` | — | Move JSON files for merged/closed PRs into `~/.pr-notes/archive/`. Manual; never runs automatically. |

All commands are exposed in the command palette. Edit / Toggle done / Delete are also surfaced in the sidebar's right-click context menu and the gutter-click quick-pick.

## Active-PR detection details

`prContext` checks for the GitHub Pull Requests extension at activation:

- If installed and active, it imports the extension's exported API and reads the current PR. It listens to the API's change events to update the active PR.
- If installed but not active, it activates the extension lazily and then proceeds as above.
- If not installed, it falls back to a best-effort inference: parse the current branch's upstream remote URL to extract `owner/repo`, then call the GitHub CLI (`gh pr view --json number,title`) if available. If neither is available, the sidebar shows "No PR detected" and adding notes is disabled.

The fallback is intentionally minimal — the primary path is the GitHub extension, which the user already uses.

## Edge cases & error handling

- **Workspace closed / no active editor** — sidebar shows the active PR's notes (file paths still resolvable from the JSON); gutter decorations only render for files that are actually open.
- **Note added to a file outside the repo root** — disallowed; show an error toast. Notes are scoped to the PR's repo.
- **Same line gets two notes** — supported; both icons render, the gutter quick-pick shows both, the sidebar lists both.
- **Corrupt JSON file** — load fails, sidebar shows an error item with a "Reveal file" action; we do not auto-rewrite.
- **Disk write fails** — error toast; in-memory state is left as-is so the user can retry.
- **Snippet collision** during full-file scan (>1 match) — we deliberately mark orphaned rather than guess. The user can re-anchor manually.
- **PR title changes** after notes are written — the JSON's `pr.title` is updated to the latest known title on each `prChanged` event, but `owner/repo/number` are immutable identity.

## Testing strategy

- Unit tests for `noteStore` covering CRUD, filename derivation, and the drift-handling algorithm against synthetic file contents.
- Unit tests for the `prContext` fallback path (URL parsing, gh CLI invocation mocked).
- Integration test in the VS Code extension test harness exercising add → edit → toggle-done → delete and verifying the sidebar tree state.
- A small fixture PR repo with prepared diffs for the drift-handling integration test (line inserted above, line edited, line deleted, file removed).

## Open questions

None as of design approval.

## Notes on non-goals

The "Non-goals" section above is the binding YAGNI list. A few clarifications on items there:

- **Sync across machines** — if the user wants this they can symlink `~/.pr-notes` to a Dropbox/iCloud folder; the extension does not need to know.
- **Sharing notes with teammates** — that is what PR comments are for; this tool exists precisely because the user wants a private channel.
- **Auto-archiving merged PRs** — `prNotes.archiveMerged` is a manual command. We deliberately avoid silent file moves.
