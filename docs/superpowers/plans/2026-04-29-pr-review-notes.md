# PR Review Notes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a personal VS Code extension that lets the user attach private per-line notes to PRs they're reviewing, persisted as JSON files in `~/.pr-notes/`.

**Architecture:** A standard `vsce`-publishable VS Code extension written in TypeScript. Three internal modules — `prContext` (active PR detection), `noteStore` (JSON CRUD + line-drift re-anchoring), and `ui` (sidebar tree + gutter decorations + input flows). No webview, no DB, no language server.

**Tech Stack:** TypeScript 5.x, VS Code Extension API (engine ≥1.85), esbuild for bundling, Mocha for unit tests, `@vscode/test-cli` + `@vscode/test-electron` for integration tests, `crypto.randomUUID` for note IDs (no external uuid dep).

---

## Prerequisites

Before starting, the engineer needs:

- Node.js ≥18 and npm
- VS Code installed (the integration test runner downloads its own copy of VS Code on first run, but you'll want VS Code locally to dev-debug the extension)
- The repo root is `/Users/kaileehamre/repos/pr-review-notes/`. All paths in this plan are relative to that directory unless explicitly absolute.

## File structure

```
pr-review-notes/
├── .gitignore
├── .vscode/
│   ├── launch.json              # F5 to debug the extension
│   └── tasks.json               # build task wired to launch.json
├── package.json                 # extension manifest + npm config
├── tsconfig.json
├── esbuild.js                   # build script
├── .vscode-test.mjs             # @vscode/test-cli config
├── .mocharc.unit.json           # Mocha config for non-VS-Code unit tests
├── README.md                    # short, personal README
├── media/
│   ├── note-open.svg
│   ├── note-done.svg
│   └── note-orphaned.svg
├── src/
│   ├── extension.ts             # activate / deactivate
│   ├── types.ts                 # Note, PrId, NotesFile, etc.
│   ├── noteStore.ts             # pure CRUD + drift resolver
│   ├── prContext.ts             # active PR detection (extension API + git fallback)
│   ├── commands.ts              # command registration
│   ├── archive.ts               # prNotes.archiveMerged
│   └── ui/
│       ├── treeProvider.ts      # sidebar TreeDataProvider
│       ├── decorations.ts       # gutter icons
│       ├── hover.ts             # hover provider
│       └── input.ts             # add / edit / delete flows
└── src/test/
    ├── unit/
    │   ├── noteStore.test.ts
    │   ├── drift.test.ts
    │   └── prContext.test.ts
    └── integration/
        ├── runner.ts            # bootstraps Mocha in VS Code
        └── extension.test.ts
```

Pure-logic modules (`noteStore`, `prContext` URL parsing, drift resolver) are tested with plain Mocha in Node. VS Code-API-touching code (TreeDataProvider, decorations, command registration) is tested in the extension host via `@vscode/test-cli`.

---

## Task 1: Project scaffolding & build pipeline

**Files:**
- Create: `pr-review-notes/.gitignore`
- Create: `pr-review-notes/package.json`
- Create: `pr-review-notes/tsconfig.json`
- Create: `pr-review-notes/esbuild.js`
- Create: `pr-review-notes/.vscode/launch.json`
- Create: `pr-review-notes/.vscode/tasks.json`
- Create: `pr-review-notes/.mocharc.unit.json`
- Create: `pr-review-notes/.vscode-test.mjs`
- Create: `pr-review-notes/src/extension.ts`
- Create: `pr-review-notes/src/test/integration/runner.ts`
- Create: `pr-review-notes/src/test/integration/extension.test.ts`
- Create: `pr-review-notes/README.md`

- [ ] **Step 1: Create .gitignore**

```
node_modules/
out/
dist/
*.vsix
.vscode-test/
.DS_Store
```

- [ ] **Step 2: Create package.json**

```json
{
  "name": "pr-review-notes",
  "displayName": "PR Review Notes",
  "description": "Private per-line notes for PRs you're reviewing in VS Code",
  "version": "0.0.1",
  "private": true,
  "publisher": "kaileehamre",
  "engines": { "vscode": "^1.85.0" },
  "categories": ["Other"],
  "activationEvents": ["onStartupFinished"],
  "main": "./dist/extension.js",
  "contributes": {
    "commands": [
      { "command": "prNotes.add",            "title": "PR Notes: Add note here" },
      { "command": "prNotes.edit",           "title": "PR Notes: Edit note" },
      { "command": "prNotes.toggleDone",     "title": "PR Notes: Toggle done" },
      { "command": "prNotes.delete",         "title": "PR Notes: Delete note" },
      { "command": "prNotes.reanchor",       "title": "PR Notes: Re-anchor orphaned note" },
      { "command": "prNotes.openSidebar",    "title": "PR Notes: Open sidebar" },
      { "command": "prNotes.archiveMerged",  "title": "PR Notes: Archive merged PRs" },
      { "command": "prNotes.toggleShowDone", "title": "PR Notes: Toggle show done" }
    ],
    "keybindings": [
      {
        "command": "prNotes.add",
        "key": "cmd+alt+n",
        "mac": "cmd+alt+n",
        "win": "ctrl+alt+n",
        "linux": "ctrl+alt+n",
        "when": "editorTextFocus"
      }
    ],
    "menus": {
      "editor/context": [
        { "command": "prNotes.add", "group": "prNotes" }
      ],
      "view/item/context": [
        { "command": "prNotes.edit",       "when": "view == prNotes.tree && viewItem == note" },
        { "command": "prNotes.toggleDone", "when": "view == prNotes.tree && viewItem == note" },
        { "command": "prNotes.delete",    "when": "view == prNotes.tree && viewItem == note" },
        { "command": "prNotes.reanchor",  "when": "view == prNotes.tree && viewItem == orphan" }
      ],
      "view/title": [
        { "command": "prNotes.toggleShowDone", "when": "view == prNotes.tree", "group": "navigation" }
      ]
    },
    "viewsContainers": {
      "activitybar": [
        {
          "id": "prNotes",
          "title": "PR Notes",
          "icon": "media/note-open.svg"
        }
      ]
    },
    "views": {
      "prNotes": [
        { "id": "prNotes.tree", "name": "Notes" }
      ]
    }
  },
  "scripts": {
    "vscode:prepublish": "npm run build",
    "build": "node esbuild.js --production",
    "watch": "node esbuild.js --watch",
    "compile-tests": "tsc -p . --outDir out",
    "test:unit": "npm run compile-tests && mocha --config .mocharc.unit.json",
    "test:integration": "npm run compile-tests && vscode-test",
    "test": "npm run test:unit && npm run test:integration"
  },
  "devDependencies": {
    "@types/mocha": "^10.0.6",
    "@types/node": "^20.0.0",
    "@types/vscode": "^1.85.0",
    "@vscode/test-cli": "^0.0.9",
    "@vscode/test-electron": "^2.4.0",
    "esbuild": "^0.21.0",
    "mocha": "^10.4.0",
    "typescript": "^5.4.0"
  }
}
```

- [ ] **Step 3: Create tsconfig.json**

```json
{
  "compilerOptions": {
    "module": "Node16",
    "moduleResolution": "Node16",
    "target": "ES2022",
    "lib": ["ES2022"],
    "outDir": "out",
    "rootDir": "src",
    "sourceMap": true,
    "strict": true,
    "noImplicitOverride": true,
    "noFallthroughCasesInSwitch": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true
  },
  "include": ["src"]
}
```

- [ ] **Step 4: Create esbuild.js**

```js
const esbuild = require('esbuild');
const watch = process.argv.includes('--watch');
const production = process.argv.includes('--production');

const ctx = esbuild.context({
  entryPoints: ['src/extension.ts'],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node18',
  outfile: 'dist/extension.js',
  external: ['vscode'],
  sourcemap: !production,
  minify: production,
  logLevel: 'info'
});

(async () => {
  const c = await ctx;
  if (watch) await c.watch();
  else { await c.rebuild(); await c.dispose(); }
})();
```

- [ ] **Step 5: Create .vscode/launch.json**

```json
{
  "version": "0.2.0",
  "configurations": [
    {
      "name": "Run Extension",
      "type": "extensionHost",
      "request": "launch",
      "args": ["--extensionDevelopmentPath=${workspaceFolder}"],
      "outFiles": ["${workspaceFolder}/dist/**/*.js"],
      "preLaunchTask": "npm: watch"
    }
  ]
}
```

- [ ] **Step 6: Create .vscode/tasks.json**

```json
{
  "version": "2.0.0",
  "tasks": [
    {
      "type": "npm",
      "script": "watch",
      "isBackground": true,
      "problemMatcher": [],
      "presentation": { "reveal": "never" }
    }
  ]
}
```

- [ ] **Step 7: Create .mocharc.unit.json**

```json
{
  "spec": "out/test/unit/**/*.test.js",
  "ui": "bdd",
  "timeout": 5000
}
```

- [ ] **Step 8: Create .vscode-test.mjs**

```js
import { defineConfig } from '@vscode/test-cli';

export default defineConfig({
  files: 'out/test/integration/**/*.test.js',
  workspaceFolder: '.vscode-test/sandbox',
  mocha: { ui: 'bdd', timeout: 20000 }
});
```

- [ ] **Step 9: Create stub src/extension.ts**

```ts
import * as vscode from 'vscode';

export function activate(_context: vscode.ExtensionContext): void {
  // Wired up in later tasks.
}

export function deactivate(): void {
  // No-op for now.
}
```

- [ ] **Step 10: Create stub integration test runner src/test/integration/runner.ts**

The `@vscode/test-cli` package handles bootstrapping Mocha for us, so this file can be omitted in the simplest setup — but a file at `src/test/integration/extension.test.ts` is required so the test runner has something to discover. Skip writing `runner.ts`; create only the placeholder test below.

- [ ] **Step 11: Create stub src/test/integration/extension.test.ts**

```ts
import * as assert from 'assert';

suite('PR Notes integration', () => {
  test('placeholder so vscode-test has a file to load', () => {
    assert.ok(true);
  });
});
```

- [ ] **Step 12: Create README.md**

```markdown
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
```

- [ ] **Step 13: Install dependencies and verify build**

Run from `/Users/kaileehamre/repos/pr-review-notes/`:

```bash
npm install
npm run build
```

Expected: `dist/extension.js` is created. No errors.

- [ ] **Step 14: Verify both test runners launch**

```bash
npm run test:unit
```
Expected: 0 passing (no unit tests yet — Mocha exits 0 when no specs match? It exits 1 with "No test files found".) **If it exits 1 with that message, that's expected at this stage** — we'll have unit tests in Task 3. Move on.

```bash
npm run test:integration
```
Expected: VS Code downloads on first run, then runs the placeholder test → 1 passing.

- [ ] **Step 15: Commit**

```bash
cd /Users/kaileehamre/repos/pr-review-notes
git add .
git commit -m "chore: scaffold extension project, build, and test runners"
```

---

## Task 2: Type definitions

**Files:**
- Create: `src/types.ts`

- [ ] **Step 1: Write src/types.ts**

```ts
export interface PrId {
  owner: string;
  repo: string;
  number: number;
}

export interface PrInfo extends PrId {
  title: string;
}

export interface Note {
  id: string;
  filePath: string;       // relative to repo root, posix-style separators
  lineStart: number;      // 1-indexed
  lineEnd: number;        // 1-indexed, inclusive
  anchorSnippet: string;  // trimmed text of lineStart at creation time
  text: string;
  done: boolean;
  orphaned: boolean;
  createdAt: string;      // ISO 8601 UTC
  updatedAt: string;      // ISO 8601 UTC
}

export interface NotesFile {
  pr: PrInfo;
  schemaVersion: 1;
  notes: Note[];
}

export type ResolveResult =
  | { kind: 'unchanged' }
  | { kind: 'relocated'; lineStart: number; lineEnd: number }
  | { kind: 'orphaned' };
```

- [ ] **Step 2: Verify it compiles**

```bash
cd /Users/kaileehamre/repos/pr-review-notes
npm run compile-tests
```
Expected: succeeds, `out/types.js` exists.

- [ ] **Step 3: Commit**

```bash
git add src/types.ts
git commit -m "feat: define core types"
```

---

## Task 3: noteStore — CRUD on JSON files (TDD)

The store is a pure module: pass it a base directory (so tests can use a temp dir), and it handles read/write of `<owner>__<repo>__<number>.json` plus per-note CRUD.

**Files:**
- Create: `src/test/unit/noteStore.test.ts`
- Create: `src/noteStore.ts`

- [ ] **Step 1: Write failing tests src/test/unit/noteStore.test.ts**

```ts
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { NoteStore } from '../../noteStore';
import type { PrInfo } from '../../types';

const PR: PrInfo = { owner: 'acme', repo: 'widgets', number: 42, title: 'Fix login' };

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pr-notes-test-'));
}

suite('NoteStore', () => {
  let dir: string;
  let store: NoteStore;

  setup(() => {
    dir = tmpDir();
    store = new NoteStore(dir);
  });

  teardown(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('list returns empty array for an unknown PR', () => {
    assert.deepStrictEqual(store.list(PR), []);
  });

  test('addNote writes to disk and returns the created note', () => {
    const note = store.addNote(PR, {
      filePath: 'src/foo.ts', lineStart: 10, lineEnd: 10,
      anchorSnippet: 'const x = 1;', text: 'check this'
    });
    assert.strictEqual(note.text, 'check this');
    assert.strictEqual(note.done, false);
    assert.strictEqual(note.orphaned, false);
    assert.match(note.id, /^[0-9a-f-]{36}$/);

    // Verify persisted to disk
    const filePath = path.join(dir, 'acme__widgets__42.json');
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    assert.strictEqual(data.notes.length, 1);
    assert.strictEqual(data.pr.number, 42);
    assert.strictEqual(data.schemaVersion, 1);
  });

  test('list returns notes after addNote', () => {
    store.addNote(PR, {
      filePath: 'src/foo.ts', lineStart: 10, lineEnd: 10,
      anchorSnippet: 'x', text: 'a'
    });
    const notes = store.list(PR);
    assert.strictEqual(notes.length, 1);
    assert.strictEqual(notes[0].text, 'a');
  });

  test('updateNote modifies text and updatedAt', async () => {
    const note = store.addNote(PR, {
      filePath: 'src/foo.ts', lineStart: 10, lineEnd: 10,
      anchorSnippet: 'x', text: 'a'
    });
    const before = note.updatedAt;
    await new Promise(r => setTimeout(r, 5));
    const updated = store.updateNote(PR, note.id, { text: 'b' });
    assert.strictEqual(updated.text, 'b');
    assert.notStrictEqual(updated.updatedAt, before);
  });

  test('deleteNote removes note and persists', () => {
    const note = store.addNote(PR, {
      filePath: 'src/foo.ts', lineStart: 10, lineEnd: 10,
      anchorSnippet: 'x', text: 'a'
    });
    store.deleteNote(PR, note.id);
    assert.deepStrictEqual(store.list(PR), []);
  });

  test('toggleDone flips done state', () => {
    const note = store.addNote(PR, {
      filePath: 'src/foo.ts', lineStart: 10, lineEnd: 10,
      anchorSnippet: 'x', text: 'a'
    });
    const t1 = store.toggleDone(PR, note.id);
    assert.strictEqual(t1.done, true);
    const t2 = store.toggleDone(PR, note.id);
    assert.strictEqual(t2.done, false);
  });

  test('updatePrTitle updates the stored title without touching notes', () => {
    store.addNote(PR, {
      filePath: 'src/foo.ts', lineStart: 1, lineEnd: 1,
      anchorSnippet: 'x', text: 'note'
    });
    store.updatePrTitle(PR, 'New title');
    const file = JSON.parse(fs.readFileSync(path.join(dir, 'acme__widgets__42.json'), 'utf8'));
    assert.strictEqual(file.pr.title, 'New title');
    assert.strictEqual(file.notes.length, 1);
  });

  test('addNote on a different PR creates a separate file', () => {
    const PR2 = { ...PR, number: 99 };
    store.addNote(PR, { filePath: 'a.ts', lineStart: 1, lineEnd: 1, anchorSnippet: 'a', text: '1' });
    store.addNote(PR2, { filePath: 'b.ts', lineStart: 2, lineEnd: 2, anchorSnippet: 'b', text: '2' });
    assert.ok(fs.existsSync(path.join(dir, 'acme__widgets__42.json')));
    assert.ok(fs.existsSync(path.join(dir, 'acme__widgets__99.json')));
  });
});
```

- [ ] **Step 2: Run tests and verify they fail**

```bash
cd /Users/kaileehamre/repos/pr-review-notes
npm run test:unit
```
Expected: build error — `Cannot find module '../../noteStore'`. Good, that's the failing-test signal.

- [ ] **Step 3: Implement src/noteStore.ts**

```ts
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import type { Note, NotesFile, PrId, PrInfo } from './types';

export interface NewNoteInput {
  filePath: string;
  lineStart: number;
  lineEnd: number;
  anchorSnippet: string;
  text: string;
}

export class NoteStore {
  constructor(private readonly baseDir: string) {
    fs.mkdirSync(baseDir, { recursive: true });
  }

  private filePathFor(pr: PrId): string {
    return path.join(this.baseDir, `${pr.owner}__${pr.repo}__${pr.number}.json`);
  }

  private read(pr: PrInfo): NotesFile {
    const f = this.filePathFor(pr);
    if (!fs.existsSync(f)) {
      return { pr, schemaVersion: 1, notes: [] };
    }
    const raw = fs.readFileSync(f, 'utf8');
    return JSON.parse(raw) as NotesFile;
  }

  private write(pr: PrInfo, file: NotesFile): void {
    const f = this.filePathFor(pr);
    fs.writeFileSync(f, JSON.stringify(file, null, 2), 'utf8');
  }

  list(pr: PrInfo): Note[] {
    return this.read(pr).notes;
  }

  addNote(pr: PrInfo, input: NewNoteInput): Note {
    const file = this.read(pr);
    file.pr = pr; // refresh title
    const now = new Date().toISOString();
    const note: Note = {
      id: randomUUID(),
      filePath: input.filePath,
      lineStart: input.lineStart,
      lineEnd: input.lineEnd,
      anchorSnippet: input.anchorSnippet,
      text: input.text,
      done: false,
      orphaned: false,
      createdAt: now,
      updatedAt: now
    };
    file.notes.push(note);
    this.write(pr, file);
    return note;
  }

  updateNote(pr: PrInfo, id: string, patch: Partial<Pick<Note, 'text' | 'lineStart' | 'lineEnd' | 'anchorSnippet' | 'done' | 'orphaned'>>): Note {
    const file = this.read(pr);
    const idx = file.notes.findIndex(n => n.id === id);
    if (idx < 0) throw new Error(`Note ${id} not found`);
    file.notes[idx] = { ...file.notes[idx], ...patch, updatedAt: new Date().toISOString() };
    this.write(pr, file);
    return file.notes[idx];
  }

  deleteNote(pr: PrInfo, id: string): void {
    const file = this.read(pr);
    file.notes = file.notes.filter(n => n.id !== id);
    this.write(pr, file);
  }

  toggleDone(pr: PrInfo, id: string): Note {
    const note = this.read(pr).notes.find(n => n.id === id);
    if (!note) throw new Error(`Note ${id} not found`);
    return this.updateNote(pr, id, { done: !note.done });
  }

  updatePrTitle(pr: PrInfo, title: string): void {
    const file = this.read(pr);
    file.pr = { ...pr, title };
    this.write(pr, file);
  }
}
```

- [ ] **Step 4: Run tests and verify they pass**

```bash
npm run test:unit
```
Expected: 8 passing.

- [ ] **Step 5: Commit**

```bash
git add src/noteStore.ts src/test/unit/noteStore.test.ts
git commit -m "feat(noteStore): CRUD operations and JSON persistence"
```

---

## Task 4: Drift resolution algorithm (TDD)

Pure function that takes a note's `(lineStart, lineEnd, anchorSnippet)` plus the current file contents and returns a `ResolveResult`.

**Files:**
- Create: `src/test/unit/drift.test.ts`
- Modify: `src/noteStore.ts` (add `resolveAnchor` exported function)

- [ ] **Step 1: Write failing tests src/test/unit/drift.test.ts**

```ts
import * as assert from 'assert';
import { resolveAnchor } from '../../noteStore';

const RANGE_DELTA_LINES = 20;

function lines(...arr: string[]): string[] { return arr; }

suite('resolveAnchor', () => {
  test('unchanged when anchor still matches', () => {
    const file = lines('a', 'b', 'const x = 1;', 'd');
    const r = resolveAnchor(file, 3, 3, 'const x = 1;');
    assert.deepStrictEqual(r, { kind: 'unchanged' });
  });

  test('relocated when line shifted within window', () => {
    // Inserted two lines above the anchor
    const file = lines('a', 'INSERTED1', 'INSERTED2', 'b', 'const x = 1;', 'd');
    const r = resolveAnchor(file, 3, 3, 'const x = 1;');
    assert.deepStrictEqual(r, { kind: 'relocated', lineStart: 5, lineEnd: 5 });
  });

  test('relocated maintains range size', () => {
    const file = lines('a', 'b', 'INSERT', 'start', 'middle', 'end', 'd');
    const r = resolveAnchor(file, 1, 3, 'start');
    assert.deepStrictEqual(r, { kind: 'relocated', lineStart: 4, lineEnd: 6 });
  });

  test('orphaned when snippet not found anywhere', () => {
    const file = lines('a', 'b', 'c', 'd');
    const r = resolveAnchor(file, 2, 2, 'NOT THERE');
    assert.deepStrictEqual(r, { kind: 'orphaned' });
  });

  test('orphaned when multiple matches exist within window', () => {
    const file = lines('foo', 'foo', 'foo', 'foo', 'foo');
    const r = resolveAnchor(file, 3, 3, 'foo');
    // Multiple matches in ±20 window AND in full file → orphaned
    assert.deepStrictEqual(r, { kind: 'orphaned' });
  });

  test('relocated via full-file scan when only one global match exists outside window', () => {
    // Build a file >40 lines so the unique match falls outside ±20 of original line 5
    const noisy = Array.from({ length: 50 }, (_, i) => `line ${i}`);
    noisy.push('UNIQUE_TARGET');
    // anchor was originally at line 5 (1-indexed)
    const r = resolveAnchor(noisy, 5, 5, 'UNIQUE_TARGET');
    assert.deepStrictEqual(r, { kind: 'relocated', lineStart: 51, lineEnd: 51 });
  });

  test('whitespace-only differences are ignored (trim)', () => {
    const file = lines('a', '  const x = 1;  ', 'c');
    const r = resolveAnchor(file, 2, 2, 'const x = 1;');
    assert.deepStrictEqual(r, { kind: 'unchanged' });
  });

  test('window scan picks the unique closer match before global', () => {
    // Snippet appears within window once, and once outside window — pick the in-window one
    const noisy = Array.from({ length: 60 }, (_, i) => `line ${i}`);
    noisy[10] = 'TARGET';
    noisy[55] = 'TARGET';
    const r = resolveAnchor(noisy, 5, 5, 'TARGET'); // window = [1, 25]
    assert.deepStrictEqual(r, { kind: 'relocated', lineStart: 11, lineEnd: 11 });
  });

  test('out-of-bounds lineStart treated as orphaned candidate, falls back to full-file scan', () => {
    const file = lines('a', 'UNIQUE', 'c');
    const r = resolveAnchor(file, 99, 99, 'UNIQUE');
    assert.deepStrictEqual(r, { kind: 'relocated', lineStart: 2, lineEnd: 2 });
  });
});
```

- [ ] **Step 2: Run tests and verify they fail**

```bash
npm run test:unit
```
Expected: build error — `resolveAnchor` is not exported from `noteStore`.

- [ ] **Step 3: Add resolveAnchor to src/noteStore.ts**

Append to `src/noteStore.ts` (after the existing `NoteStore` class):

```ts
import type { ResolveResult } from './types';

const WINDOW = 20;

export function resolveAnchor(
  fileLines: string[],
  lineStart: number,
  lineEnd: number,
  anchorSnippet: string
): ResolveResult {
  const trimmed = anchorSnippet.trim();
  const matches = (idx0: number) =>
    idx0 >= 0 && idx0 < fileLines.length && fileLines[idx0].trim() === trimmed;

  // 1. Original line still matches?
  if (matches(lineStart - 1)) return { kind: 'unchanged' };

  const range = lineEnd - lineStart;

  // 2. Window scan ±WINDOW lines (1-indexed)
  const winStart = Math.max(1, lineStart - WINDOW);
  const winEnd = Math.min(fileLines.length, lineStart + WINDOW);
  const winHits: number[] = [];
  for (let i = winStart; i <= winEnd; i++) {
    if (fileLines[i - 1].trim() === trimmed) winHits.push(i);
  }
  if (winHits.length === 1) {
    const newStart = winHits[0];
    return { kind: 'relocated', lineStart: newStart, lineEnd: newStart + range };
  }

  // 3. Full-file scan
  const allHits: number[] = [];
  for (let i = 1; i <= fileLines.length; i++) {
    if (fileLines[i - 1].trim() === trimmed) allHits.push(i);
  }
  if (allHits.length === 1) {
    const newStart = allHits[0];
    return { kind: 'relocated', lineStart: newStart, lineEnd: newStart + range };
  }

  return { kind: 'orphaned' };
}
```

The `import type { ResolveResult }` line should be merged with the existing `import type { ... } from './types'` near the top of the file. Final import becomes: `import type { Note, NotesFile, PrId, PrInfo, ResolveResult } from './types';`. The `ResolveResult` type is currently unused inside the class — that's fine, the function below is its only consumer.

- [ ] **Step 4: Run tests and verify they pass**

```bash
npm run test:unit
```
Expected: all noteStore + drift tests pass (17 passing total).

- [ ] **Step 5: Commit**

```bash
git add src/noteStore.ts src/test/unit/drift.test.ts
git commit -m "feat(noteStore): line-drift resolution algorithm"
```

---

## Task 5: prContext — fallback URL parsing & gh CLI (TDD)

We test the easier path first: parsing git remote URLs and shelling to `gh`. The GitHub-extension-API path comes in Task 6.

**Files:**
- Create: `src/test/unit/prContext.test.ts`
- Create: `src/prContext.ts`

- [ ] **Step 1: Write failing tests src/test/unit/prContext.test.ts**

```ts
import * as assert from 'assert';
import { parseRepoFromRemote } from '../../prContext';

suite('parseRepoFromRemote', () => {
  test('parses https URL', () => {
    assert.deepStrictEqual(
      parseRepoFromRemote('https://github.com/acme/widgets.git'),
      { owner: 'acme', repo: 'widgets' }
    );
  });

  test('parses https URL without .git suffix', () => {
    assert.deepStrictEqual(
      parseRepoFromRemote('https://github.com/acme/widgets'),
      { owner: 'acme', repo: 'widgets' }
    );
  });

  test('parses ssh URL', () => {
    assert.deepStrictEqual(
      parseRepoFromRemote('git@github.com:acme/widgets.git'),
      { owner: 'acme', repo: 'widgets' }
    );
  });

  test('parses ssh URL without .git', () => {
    assert.deepStrictEqual(
      parseRepoFromRemote('git@github.com:acme/widgets'),
      { owner: 'acme', repo: 'widgets' }
    );
  });

  test('returns null for non-GitHub URL', () => {
    assert.strictEqual(parseRepoFromRemote('https://gitlab.com/acme/widgets.git'), null);
  });

  test('returns null for malformed input', () => {
    assert.strictEqual(parseRepoFromRemote(''), null);
    assert.strictEqual(parseRepoFromRemote('garbage'), null);
  });
});
```

- [ ] **Step 2: Run tests and verify they fail**

```bash
npm run test:unit
```
Expected: build error — `parseRepoFromRemote` not exported.

- [ ] **Step 3: Implement src/prContext.ts**

```ts
import * as vscode from 'vscode';
import { execFile } from 'child_process';
import { promisify } from 'util';
import type { PrInfo } from './types';

const exec = promisify(execFile);

export type PrContextListener = (pr: PrInfo | undefined) => void;

export function parseRepoFromRemote(url: string): { owner: string; repo: string } | null {
  if (!url) return null;
  // git@github.com:owner/repo(.git)?
  const ssh = /^git@github\.com:([^/]+)\/([^/]+?)(?:\.git)?$/.exec(url);
  if (ssh) return { owner: ssh[1], repo: ssh[2] };
  // https://github.com/owner/repo(.git)?
  const https = /^https?:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url);
  if (https) return { owner: https[1], repo: https[2] };
  return null;
}

interface GhPrViewJson {
  number: number;
  title: string;
}

async function ghPrView(cwd: string): Promise<GhPrViewJson | null> {
  try {
    const { stdout } = await exec('gh', ['pr', 'view', '--json', 'number,title'], { cwd });
    const parsed = JSON.parse(stdout) as GhPrViewJson;
    if (typeof parsed.number !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

async function gitRemoteOriginUrl(cwd: string): Promise<string | null> {
  try {
    const { stdout } = await exec('git', ['remote', 'get-url', 'origin'], { cwd });
    return stdout.trim();
  } catch {
    return null;
  }
}

export class PrContext {
  private current: PrInfo | undefined;
  private readonly emitter = new vscode.EventEmitter<PrInfo | undefined>();
  readonly onDidChange = this.emitter.event;

  get active(): PrInfo | undefined { return this.current; }

  /** Re-detect the active PR. Tries the GitHub PR extension first, then falls back. */
  async refresh(): Promise<void> {
    const fromExt = await this.fromGithubExtension();
    const next = fromExt ?? (await this.fromFallback());
    if (!prInfoEqual(this.current, next)) {
      this.current = next;
      this.emitter.fire(this.current);
    }
  }

  private async fromGithubExtension(): Promise<PrInfo | undefined> {
    // Filled in in Task 6.
    return undefined;
  }

  private async fromFallback(): Promise<PrInfo | undefined> {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders || folders.length === 0) return undefined;
    const cwd = folders[0].uri.fsPath;
    const remote = await gitRemoteOriginUrl(cwd);
    if (!remote) return undefined;
    const parsed = parseRepoFromRemote(remote);
    if (!parsed) return undefined;
    const pr = await ghPrView(cwd);
    if (!pr) return undefined;
    return { owner: parsed.owner, repo: parsed.repo, number: pr.number, title: pr.title };
  }

  dispose(): void { this.emitter.dispose(); }
}

function prInfoEqual(a: PrInfo | undefined, b: PrInfo | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.owner === b.owner && a.repo === b.repo && a.number === b.number && a.title === b.title;
}
```

- [ ] **Step 4: Run tests and verify they pass**

```bash
npm run test:unit
```
Expected: 6 new passing (URL parsing); total 23 passing.

- [ ] **Step 5: Commit**

```bash
git add src/prContext.ts src/test/unit/prContext.test.ts
git commit -m "feat(prContext): git remote + gh CLI fallback for active PR detection"
```

---

## Task 6: prContext — GitHub Pull Requests extension API

The official extension exports an API surface. We read the active PR from it and subscribe to changes.

**Files:**
- Modify: `src/prContext.ts` (fill in `fromGithubExtension`)

- [ ] **Step 1: Read what the GitHub extension exports**

The extension is `GitHub.vscode-pull-request-github`. Its exported API at runtime is shaped roughly:

```ts
interface GitHubPullRequestApi {
  readonly onDidChangeActivePullRequest: vscode.Event<void>;
  getActivePullRequest(): {
    number: number;
    title: string;
    base: { repositoryCloneUrl: { owner: string; repositoryName: string } };
  } | undefined;
}
```

We don't depend on the extension's types package — we treat the export as `any` and shape-check at runtime.

- [ ] **Step 2: Implement fromGithubExtension and subscribe to its events**

Replace the stub in `src/prContext.ts`:

```ts
private async fromGithubExtension(): Promise<PrInfo | undefined> {
  const ext = vscode.extensions.getExtension('GitHub.vscode-pull-request-github');
  if (!ext) return undefined;
  if (!ext.isActive) {
    try { await ext.activate(); } catch { return undefined; }
  }
  const api: any = ext.exports;
  if (!api || typeof api.getActivePullRequest !== 'function') return undefined;
  const pr = api.getActivePullRequest();
  if (!pr) return undefined;
  const owner = pr.base?.repositoryCloneUrl?.owner;
  const repo = pr.base?.repositoryCloneUrl?.repositoryName;
  if (typeof owner !== 'string' || typeof repo !== 'string' || typeof pr.number !== 'number') {
    return undefined;
  }
  return { owner, repo, number: pr.number, title: pr.title ?? '' };
}
```

Also add a method to wire up to the extension's change events. Add inside the `PrContext` class:

```ts
private extDisposable?: vscode.Disposable;

async start(): Promise<void> {
  await this.refresh();
  const ext = vscode.extensions.getExtension('GitHub.vscode-pull-request-github');
  if (ext) {
    if (!ext.isActive) { try { await ext.activate(); } catch { /* ignore */ } }
    const api: any = ext.exports;
    if (api?.onDidChangeActivePullRequest) {
      this.extDisposable = api.onDidChangeActivePullRequest(() => { void this.refresh(); });
    }
  }
}
```

Update `dispose`:

```ts
dispose(): void {
  this.extDisposable?.dispose();
  this.emitter.dispose();
}
```

- [ ] **Step 3: Verify compile**

```bash
cd /Users/kaileehamre/repos/pr-review-notes
npm run compile-tests
```
Expected: succeeds. Existing unit tests still pass:
```bash
npm run test:unit
```
Expected: 23 passing.

- [ ] **Step 4: Commit**

```bash
git add src/prContext.ts
git commit -m "feat(prContext): integrate with GitHub PR extension API"
```

---

## Task 7: UI — TreeDataProvider (sidebar)

The sidebar reads from `NoteStore`, groups notes by file, surfaces an "Orphaned" section, and supports a `showDone` toggle.

**Files:**
- Create: `src/ui/treeProvider.ts`

- [ ] **Step 1: Implement src/ui/treeProvider.ts**

```ts
import * as vscode from 'vscode';
import * as path from 'path';
import type { NoteStore } from '../noteStore';
import type { PrContext } from '../prContext';
import type { Note, PrInfo } from '../types';

type Item = HeaderItem | FileItem | NoteItem | OrphanedHeaderItem | EmptyItem;

class HeaderItem extends vscode.TreeItem {
  readonly kind = 'header' as const;
  constructor(pr: PrInfo) {
    super(`PR #${pr.number} — ${pr.title}`, vscode.TreeItemCollapsibleState.None);
    this.contextValue = 'header';
    this.iconPath = new vscode.ThemeIcon('git-pull-request');
  }
}

class FileItem extends vscode.TreeItem {
  readonly kind = 'file' as const;
  constructor(public readonly filePath: string, public readonly notes: Note[]) {
    super(`${filePath} (${notes.length})`, vscode.TreeItemCollapsibleState.Expanded);
    this.contextValue = 'file';
    this.iconPath = vscode.ThemeIcon.File;
    this.resourceUri = vscode.Uri.file(filePath);
  }
}

class NoteItem extends vscode.TreeItem {
  readonly kind = 'note' as const;
  constructor(public readonly note: Note) {
    const checkbox = note.done ? '☑' : '☐';
    const label = `${checkbox} L${note.lineStart}  ${truncate(note.text, 60)}`;
    super(label, vscode.TreeItemCollapsibleState.None);
    this.contextValue = 'note';
    this.tooltip = note.text;
    this.command = {
      command: 'prNotes.revealNote',
      title: 'Reveal',
      arguments: [note]
    };
    if (note.done) this.description = '(done)';
  }
}

class OrphanedHeaderItem extends vscode.TreeItem {
  readonly kind = 'orphan-header' as const;
  constructor(count: number) {
    super(`Orphaned (${count})`, vscode.TreeItemCollapsibleState.Expanded);
    this.contextValue = 'orphan-header';
    this.iconPath = new vscode.ThemeIcon('warning');
  }
}

class OrphanItem extends vscode.TreeItem {
  readonly kind = 'orphan' as const;
  constructor(public readonly note: Note) {
    super(`⚠ ${note.filePath} — "${truncate(note.text, 50)}"`, vscode.TreeItemCollapsibleState.None);
    this.contextValue = 'orphan';
    this.tooltip = note.text;
  }
}

class EmptyItem extends vscode.TreeItem {
  readonly kind = 'empty' as const;
  constructor(message: string) {
    super(message, vscode.TreeItemCollapsibleState.None);
    this.contextValue = 'empty';
  }
}

function truncate(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n - 1) + '…';
}

export class NotesTreeProvider implements vscode.TreeDataProvider<Item | OrphanItem> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private showDone = false;

  constructor(private readonly store: NoteStore, private readonly prCtx: PrContext) {
    prCtx.onDidChange(() => this.refresh());
  }

  refresh(): void { this._onDidChangeTreeData.fire(); }

  toggleShowDone(): void {
    this.showDone = !this.showDone;
    this.refresh();
  }

  getTreeItem(el: Item | OrphanItem): vscode.TreeItem { return el; }

  getChildren(el?: Item | OrphanItem): (Item | OrphanItem)[] {
    const pr = this.prCtx.active;
    if (!pr) return [new EmptyItem('No PR detected')];
    const all = this.store.list(pr);
    if (all.length === 0) return [
      new HeaderItem(pr),
      new EmptyItem('No notes yet — Cmd+Alt+N on a line')
    ];

    if (!el) {
      const live = all.filter(n => !n.orphaned);
      const orphans = all.filter(n => n.orphaned);
      const fileGroups = groupByFile(live);
      const out: (Item | OrphanItem)[] = [new HeaderItem(pr)];
      for (const [filePath, notes] of fileGroups) {
        out.push(new FileItem(filePath, notes));
      }
      if (orphans.length > 0) out.push(new OrphanedHeaderItem(orphans.length));
      return out;
    }

    if (el instanceof FileItem) {
      const visible = this.showDone ? el.notes : el.notes.filter(n => !n.done);
      return visible
        .sort((a, b) => a.lineStart - b.lineStart)
        .map(n => new NoteItem(n));
    }

    if (el instanceof OrphanedHeaderItem) {
      const orphans = all.filter(n => n.orphaned);
      return orphans.map(n => new OrphanItem(n));
    }

    return [];
  }
}

function groupByFile(notes: Note[]): Map<string, Note[]> {
  const m = new Map<string, Note[]>();
  for (const n of notes) {
    const arr = m.get(n.filePath) ?? [];
    arr.push(n);
    m.set(n.filePath, arr);
  }
  return new Map([...m.entries()].sort(([a], [b]) => a.localeCompare(b)));
}
```

- [ ] **Step 2: Verify compile**

```bash
npm run compile-tests
```
Expected: succeeds.

- [ ] **Step 3: Commit**

```bash
git add src/ui/treeProvider.ts
git commit -m "feat(ui): sidebar TreeDataProvider with files / notes / orphaned grouping"
```

---

## Task 8: UI — Gutter decorations

Three SVG icons + a manager that re-applies decorations whenever the active editor or notes change.

**Files:**
- Create: `media/note-open.svg`
- Create: `media/note-done.svg`
- Create: `media/note-orphaned.svg`
- Create: `src/ui/decorations.ts`

- [ ] **Step 1: Create media/note-open.svg**

```xml
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="#f0a020"/></svg>
```

- [ ] **Step 2: Create media/note-done.svg**

```xml
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="none" stroke="#888" stroke-width="1.5"/></svg>
```

- [ ] **Step 3: Create media/note-orphaned.svg**

```xml
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><polygon points="8,2 14,14 2,14" fill="#cc4444"/></svg>
```

- [ ] **Step 4: Implement src/ui/decorations.ts**

```ts
import * as vscode from 'vscode';
import * as path from 'path';
import type { NoteStore } from '../noteStore';
import type { PrContext } from '../prContext';
import type { Note } from '../types';

export class DecorationManager {
  private readonly open: vscode.TextEditorDecorationType;
  private readonly done: vscode.TextEditorDecorationType;
  private readonly orphan: vscode.TextEditorDecorationType;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly store: NoteStore,
    private readonly prCtx: PrContext,
    private readonly repoRoot: () => string | undefined
  ) {
    const icon = (name: string) => vscode.Uri.joinPath(this.extensionUri, 'media', name);
    this.open = vscode.window.createTextEditorDecorationType({ gutterIconPath: icon('note-open.svg'), gutterIconSize: 'contain' });
    this.done = vscode.window.createTextEditorDecorationType({ gutterIconPath: icon('note-done.svg'), gutterIconSize: 'contain' });
    this.orphan = vscode.window.createTextEditorDecorationType({ gutterIconPath: icon('note-orphaned.svg'), gutterIconSize: 'contain' });

    this.disposables.push(
      vscode.window.onDidChangeActiveTextEditor(e => e && this.applyTo(e)),
      prCtx.onDidChange(() => this.applyAll())
    );
  }

  applyAll(): void {
    for (const editor of vscode.window.visibleTextEditors) this.applyTo(editor);
  }

  applyTo(editor: vscode.TextEditor): void {
    const pr = this.prCtx.active;
    const root = this.repoRoot();
    if (!pr || !root) {
      editor.setDecorations(this.open, []);
      editor.setDecorations(this.done, []);
      editor.setDecorations(this.orphan, []);
      return;
    }
    const editorPath = editor.document.uri.fsPath;
    const rel = path.relative(root, editorPath).split(path.sep).join('/');
    const notes = this.store.list(pr).filter(n => n.filePath === rel && !n.orphaned);

    const openR: vscode.DecorationOptions[] = [];
    const doneR: vscode.DecorationOptions[] = [];
    for (const n of notes) {
      const range = new vscode.Range(n.lineStart - 1, 0, n.lineStart - 1, 0);
      const opts: vscode.DecorationOptions = { range, hoverMessage: noteHover(n) };
      (n.done ? doneR : openR).push(opts);
    }
    editor.setDecorations(this.open, openR);
    editor.setDecorations(this.done, doneR);
    editor.setDecorations(this.orphan, []); // orphans live in sidebar, not gutter
  }

  dispose(): void {
    this.open.dispose(); this.done.dispose(); this.orphan.dispose();
    this.disposables.forEach(d => d.dispose());
  }
}

function noteHover(n: Note): vscode.MarkdownString {
  const md = new vscode.MarkdownString();
  md.appendMarkdown(`**${n.done ? '☑ done' : '☐ note'}** — L${n.lineStart}\n\n${escapeMd(n.text)}`);
  return md;
}

function escapeMd(s: string): string {
  return s.replace(/([\\`*_{}[\]()#+\-.!])/g, '\\$1');
}
```

- [ ] **Step 5: Verify compile**

```bash
npm run compile-tests
```
Expected: succeeds.

- [ ] **Step 6: Commit**

```bash
git add media/ src/ui/decorations.ts
git commit -m "feat(ui): gutter decorations for open / done / orphaned notes"
```

---

## Task 9: UI — Hover provider

The decoration's `hoverMessage` already shows the note text on hover, but only over the gutter icon's range (column 0). To make the hover trigger anywhere on the noted line, we add a real `HoverProvider`.

**Files:**
- Create: `src/ui/hover.ts`

- [ ] **Step 1: Implement src/ui/hover.ts**

```ts
import * as vscode from 'vscode';
import * as path from 'path';
import type { NoteStore } from '../noteStore';
import type { PrContext } from '../prContext';

export class NotesHoverProvider implements vscode.HoverProvider {
  constructor(
    private readonly store: NoteStore,
    private readonly prCtx: PrContext,
    private readonly repoRoot: () => string | undefined
  ) {}

  provideHover(doc: vscode.TextDocument, position: vscode.Position): vscode.ProviderResult<vscode.Hover> {
    const pr = this.prCtx.active;
    const root = this.repoRoot();
    if (!pr || !root) return undefined;
    const rel = path.relative(root, doc.uri.fsPath).split(path.sep).join('/');
    const line1 = position.line + 1;
    const notes = this.store.list(pr).filter(n => n.filePath === rel && !n.orphaned && line1 >= n.lineStart && line1 <= n.lineEnd);
    if (notes.length === 0) return undefined;

    const md = new vscode.MarkdownString(undefined, true);
    md.isTrusted = false;
    for (const n of notes) {
      md.appendMarkdown(`**${n.done ? '☑' : '☐'} L${n.lineStart}** — ${n.text}\n\n`);
    }
    return new vscode.Hover(md);
  }
}
```

- [ ] **Step 2: Verify compile**

```bash
npm run compile-tests
```
Expected: succeeds.

- [ ] **Step 3: Commit**

```bash
git add src/ui/hover.ts
git commit -m "feat(ui): hover provider showing notes on hovered line"
```

---

## Task 10: UI — Add / edit / delete input flows

Wraps `showInputBox` for note creation and editing. Empty input on edit triggers a delete confirmation.

**Files:**
- Create: `src/ui/input.ts`

- [ ] **Step 1: Implement src/ui/input.ts**

```ts
import * as vscode from 'vscode';
import * as path from 'path';
import type { NoteStore } from '../noteStore';
import type { PrContext } from '../prContext';
import type { Note } from '../types';

export class NoteInput {
  constructor(
    private readonly store: NoteStore,
    private readonly prCtx: PrContext,
    private readonly repoRoot: () => string | undefined,
    private readonly onChange: () => void
  ) {}

  async addAtCursor(editor: vscode.TextEditor): Promise<void> {
    const pr = this.prCtx.active;
    if (!pr) {
      vscode.window.showWarningMessage('PR Notes: no active PR detected.');
      return;
    }
    const root = this.repoRoot();
    if (!root) {
      vscode.window.showWarningMessage('PR Notes: no workspace folder.');
      return;
    }
    const editorPath = editor.document.uri.fsPath;
    const rel = path.relative(root, editorPath).split(path.sep).join('/');
    if (rel.startsWith('..')) {
      vscode.window.showErrorMessage('PR Notes: file is outside the workspace root.');
      return;
    }

    const sel = editor.selection;
    const lineStart = sel.start.line + 1;
    const lineEnd = sel.end.line + 1;
    const anchorLine = editor.document.lineAt(sel.start.line).text;

    const text = await vscode.window.showInputBox({
      prompt: `Note for ${rel}:${lineStart}${lineStart !== lineEnd ? `–${lineEnd}` : ''}`,
      placeHolder: 'come back to this…'
    });
    if (text === undefined) return;
    if (text.trim() === '') return;

    this.store.addNote(pr, {
      filePath: rel,
      lineStart, lineEnd,
      anchorSnippet: anchorLine.trim(),
      text: text.trim()
    });
    this.onChange();
  }

  async edit(note: Note): Promise<void> {
    const pr = this.prCtx.active;
    if (!pr) return;
    const text = await vscode.window.showInputBox({
      prompt: 'Edit note (clear and submit to delete)',
      value: note.text
    });
    if (text === undefined) return; // cancel
    if (text.trim() === '') {
      const ok = await vscode.window.showWarningMessage(
        'Delete this note?', { modal: true }, 'Delete'
      );
      if (ok === 'Delete') this.store.deleteNote(pr, note.id);
      this.onChange();
      return;
    }
    this.store.updateNote(pr, note.id, { text: text.trim() });
    this.onChange();
  }

  async delete(note: Note): Promise<void> {
    const pr = this.prCtx.active;
    if (!pr) return;
    const ok = await vscode.window.showWarningMessage(
      'Delete this note?', { modal: true }, 'Delete'
    );
    if (ok === 'Delete') {
      this.store.deleteNote(pr, note.id);
      this.onChange();
    }
  }

  toggleDone(note: Note): void {
    const pr = this.prCtx.active;
    if (!pr) return;
    this.store.toggleDone(pr, note.id);
    this.onChange();
  }

  async reanchorOrphan(note: Note): Promise<void> {
    const pr = this.prCtx.active;
    if (!pr) return;
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      vscode.window.showWarningMessage('PR Notes: open the file and place cursor on the desired line first.');
      return;
    }
    const root = this.repoRoot();
    if (!root) return;
    const rel = path.relative(root, editor.document.uri.fsPath).split(path.sep).join('/');
    const lineStart = editor.selection.start.line + 1;
    const lineEnd = editor.selection.end.line + 1;
    const anchorLine = editor.document.lineAt(editor.selection.start.line).text;
    this.store.updateNote(pr, note.id, {
      lineStart, lineEnd,
      anchorSnippet: anchorLine.trim(),
      orphaned: false
    });
    // We don't have a way to update filePath via the patch type — extend it if the note moved files.
    // For v1, keep filePath on the note unchanged and only re-anchor within same file.
    this.onChange();
  }
}
```

- [ ] **Step 2: Allow filePath in update patch**

The reanchor flow above only updates lines, but if the file is renamed during a force-push the orphan may need a new `filePath`. For simplicity in v1 we keep `filePath` immutable on re-anchor and require the note to be deleted/recreated if the file moved. (Add this caveat in the README if you like, but no code change needed beyond what's above.)

- [ ] **Step 3: Verify compile**

```bash
npm run compile-tests
```
Expected: succeeds.

- [ ] **Step 4: Commit**

```bash
git add src/ui/input.ts
git commit -m "feat(ui): add / edit / delete / reanchor input flows"
```

---

## Task 11: Commands & extension activation glue

Wire everything together in `extension.ts` and a small `commands.ts` registrar.

**Files:**
- Create: `src/commands.ts`
- Modify: `src/extension.ts`

- [ ] **Step 1: Create src/commands.ts**

```ts
import * as vscode from 'vscode';
import * as path from 'path';
import { NoteStore } from './noteStore';
import { PrContext } from './prContext';
import { NotesTreeProvider } from './ui/treeProvider';
import { DecorationManager } from './ui/decorations';
import { NoteInput } from './ui/input';
import type { Note } from './types';

export interface Wiring {
  store: NoteStore;
  prCtx: PrContext;
  tree: NotesTreeProvider;
  decos: DecorationManager;
  input: NoteInput;
  repoRoot: () => string | undefined;
}

export function registerCommands(ctx: vscode.ExtensionContext, w: Wiring): void {
  const refresh = () => { w.tree.refresh(); w.decos.applyAll(); };

  const reg = (id: string, fn: (...args: any[]) => any) =>
    ctx.subscriptions.push(vscode.commands.registerCommand(id, fn));

  reg('prNotes.add', async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) { vscode.window.showWarningMessage('PR Notes: open a file first.'); return; }
    await w.input.addAtCursor(editor);
  });

  reg('prNotes.edit', async (item: { note: Note }) => {
    if (item?.note) await w.input.edit(item.note);
  });

  reg('prNotes.toggleDone', (item: { note: Note }) => {
    if (item?.note) w.input.toggleDone(item.note);
  });

  reg('prNotes.delete', async (item: { note: Note }) => {
    if (item?.note) await w.input.delete(item.note);
  });

  reg('prNotes.reanchor', async (item: { note: Note }) => {
    if (item?.note) await w.input.reanchorOrphan(item.note);
  });

  reg('prNotes.openSidebar', async () => {
    await vscode.commands.executeCommand('workbench.view.extension.prNotes');
  });

  reg('prNotes.toggleShowDone', () => { w.tree.toggleShowDone(); });

  reg('prNotes.revealNote', async (note: Note) => {
    const root = w.repoRoot();
    if (!root) return;
    const uri = vscode.Uri.file(path.join(root, note.filePath));
    const doc = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(doc);
    const range = new vscode.Range(note.lineStart - 1, 0, note.lineStart - 1, 0);
    editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
    editor.selection = new vscode.Selection(range.start, range.start);
  });

  reg('prNotes.archiveMerged', async () => {
    await vscode.commands.executeCommand('prNotes._archiveMergedImpl'); // wired in Task 13
  });
}
```

- [ ] **Step 2: Replace src/extension.ts**

```ts
import * as vscode from 'vscode';
import * as path from 'path';
import * as os from 'os';
import { NoteStore } from './noteStore';
import { PrContext } from './prContext';
import { NotesTreeProvider } from './ui/treeProvider';
import { DecorationManager } from './ui/decorations';
import { NotesHoverProvider } from './ui/hover';
import { NoteInput } from './ui/input';
import { registerCommands } from './commands';

let prCtx: PrContext | undefined;
let decos: DecorationManager | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const baseDir = path.join(os.homedir(), '.pr-notes');
  const store = new NoteStore(baseDir);
  prCtx = new PrContext();

  const repoRoot = () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

  const tree = new NotesTreeProvider(store, prCtx);
  const treeView = vscode.window.createTreeView('prNotes.tree', { treeDataProvider: tree });
  context.subscriptions.push(treeView);

  decos = new DecorationManager(context.extensionUri, store, prCtx, repoRoot);

  const hover = new NotesHoverProvider(store, prCtx, repoRoot);
  context.subscriptions.push(vscode.languages.registerHoverProvider({ scheme: 'file' }, hover));

  const input = new NoteInput(store, prCtx, repoRoot, () => {
    tree.refresh();
    decos?.applyAll();
  });

  registerCommands(context, { store, prCtx, tree, decos, input, repoRoot });

  // Re-apply decorations when files open or notes change
  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(() => decos?.applyAll()),
    vscode.window.onDidChangeActiveTextEditor(e => e && decos?.applyTo(e)),
  );

  // Keep PR title in sync
  prCtx.onDidChange(pr => { if (pr) store.updatePrTitle(pr, pr.title); });

  await prCtx.start();
  decos.applyAll();
}

export function deactivate(): void {
  prCtx?.dispose();
  decos?.dispose();
}
```

- [ ] **Step 3: Verify build and load**

```bash
cd /Users/kaileehamre/repos/pr-review-notes
npm run build
```
Expected: `dist/extension.js` rebuilt with no errors.

- [ ] **Step 4: Smoke-test in VS Code**

Open `/Users/kaileehamre/repos/pr-review-notes/` in VS Code and press `F5` to launch the extension dev host. In the new window:
1. Open one of your real repos (e.g. `/Users/kaileehamre/repos/CleverBenefits`).
2. Activity bar should show a "PR Notes" icon. Click it.
3. With no PR detected, the sidebar should say "No PR detected".
4. Open a file, place cursor on a line, press `Cmd+Alt+N`, type a note, hit Enter.
5. (Without a real PR active, the note will fail with a warning toast — that's expected.)

Real validation comes via the integration test in Task 13. This step is a basic "did it load" check.

- [ ] **Step 5: Commit**

```bash
git add src/extension.ts src/commands.ts
git commit -m "feat: wire commands, decorations, tree, hover, and PR detection"
```

---

## Task 12: Drift re-resolution on file open

When a tracked file opens, we should re-resolve its notes' anchors and persist the results.

**Files:**
- Modify: `src/extension.ts` (add a function that reanchors on open)
- Modify: `src/noteStore.ts` (add a helper to apply a `ResolveResult` to a note)

- [ ] **Step 1: Add applyResolve to NoteStore**

In `src/noteStore.ts`, add to the `NoteStore` class:

```ts
applyResolve(pr: PrInfo, id: string, result: ResolveResult): Note {
  if (result.kind === 'unchanged') {
    const cur = this.read(pr).notes.find(n => n.id === id);
    if (!cur) throw new Error(`Note ${id} not found`);
    return cur;
  }
  if (result.kind === 'relocated') {
    return this.updateNote(pr, id, {
      lineStart: result.lineStart,
      lineEnd: result.lineEnd,
      orphaned: false
    });
  }
  // orphaned
  return this.updateNote(pr, id, { orphaned: true });
}
```

- [ ] **Step 2: Import resolveAnchor at top of extension.ts**

Add to the existing imports block:

```ts
import { NoteStore, resolveAnchor } from './noteStore';
```

(Replaces the existing `import { NoteStore } from './noteStore';` line.)

- [ ] **Step 3: Add reanchorOnOpen to extension.ts**

Add this near the other handler wiring inside `activate`:

```ts
const reanchorOnOpen = (doc: vscode.TextDocument) => {
  const pr = prCtx?.active;
  const root = repoRoot();
  if (!pr || !root || doc.uri.scheme !== 'file') return;
  const rel = path.relative(root, doc.uri.fsPath).split(path.sep).join('/');
  if (rel.startsWith('..')) return;
  const lines = doc.getText().split(/\r?\n/);
  const notes = store.list(pr).filter(n => n.filePath === rel);
  let changed = false;
  for (const n of notes) {
    const r = resolveAnchor(lines, n.lineStart, n.lineEnd, n.anchorSnippet);
    if (r.kind !== 'unchanged') {
      store.applyResolve(pr, n.id, r);
      changed = true;
    }
  }
  if (changed) {
    tree.refresh();
    decos?.applyAll();
  }
};

context.subscriptions.push(
  vscode.workspace.onDidOpenTextDocument(reanchorOnOpen),
  vscode.workspace.onDidChangeTextDocument(e => reanchorOnOpen(e.document))
);

// Run once for already-open editors
for (const editor of vscode.window.visibleTextEditors) {
  reanchorOnOpen(editor.document);
}
```

- [ ] **Step 4: Verify compile**

```bash
npm run compile-tests
```
Expected: succeeds.

- [ ] **Step 5: Commit**

```bash
git add src/noteStore.ts src/extension.ts
git commit -m "feat: re-resolve note anchors on file open and edit"
```

---

## Task 13: archiveMerged command

Calls `gh pr view --json state,number` for each notes file's PR, and moves files for `MERGED` / `CLOSED` PRs into `~/.pr-notes/archive/`.

**Files:**
- Create: `src/archive.ts`
- Modify: `src/extension.ts` (register the command)

- [ ] **Step 1: Implement src/archive.ts**

```ts
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { execFile } from 'child_process';
import { promisify } from 'util';

const exec = promisify(execFile);

export async function archiveMerged(baseDir: string, repoRoot: string | undefined): Promise<void> {
  if (!repoRoot) {
    vscode.window.showWarningMessage('PR Notes: open a workspace folder before archiving.');
    return;
  }
  const archiveDir = path.join(baseDir, 'archive');
  fs.mkdirSync(archiveDir, { recursive: true });

  const files = fs.readdirSync(baseDir).filter(f => f.endsWith('.json'));
  let moved = 0;
  for (const f of files) {
    const m = /^(.+)__(.+)__(\d+)\.json$/.exec(f);
    if (!m) continue;
    const [, owner, repo, numStr] = m;
    const number = Number(numStr);
    try {
      const { stdout } = await exec('gh', ['pr', 'view', String(number), '--repo', `${owner}/${repo}`, '--json', 'state'], { cwd: repoRoot });
      const state = (JSON.parse(stdout).state ?? '').toUpperCase();
      if (state === 'MERGED' || state === 'CLOSED') {
        fs.renameSync(path.join(baseDir, f), path.join(archiveDir, f));
        moved++;
      }
    } catch {
      // Couldn't determine state — skip silently.
    }
  }
  vscode.window.showInformationMessage(`PR Notes: archived ${moved} file(s).`);
}
```

- [ ] **Step 2: Wire the command in extension.ts**

Replace the placeholder `prNotes.archiveMerged` registration. In `commands.ts`, change the `archiveMerged` registration from:

```ts
reg('prNotes.archiveMerged', async () => {
  await vscode.commands.executeCommand('prNotes._archiveMergedImpl');
});
```

to:

```ts
reg('prNotes.archiveMerged', async () => {
  const { archiveMerged } = await import('./archive');
  await archiveMerged(w.archiveBaseDir, w.repoRoot());
});
```

And extend the `Wiring` interface in `commands.ts`:

```ts
export interface Wiring {
  store: NoteStore;
  prCtx: PrContext;
  tree: NotesTreeProvider;
  decos: DecorationManager;
  input: NoteInput;
  repoRoot: () => string | undefined;
  archiveBaseDir: string;
}
```

In `extension.ts`, pass `archiveBaseDir: baseDir` into `registerCommands`:

```ts
registerCommands(context, { store, prCtx, tree, decos, input, repoRoot, archiveBaseDir: baseDir });
```

- [ ] **Step 3: Verify compile and unit tests still pass**

```bash
npm run compile-tests
npm run test:unit
```
Expected: all unit tests still passing (23).

- [ ] **Step 4: Commit**

```bash
git add src/archive.ts src/commands.ts src/extension.ts
git commit -m "feat(archive): manual archive of merged/closed PRs via gh"
```

---

## Task 14: Integration test — end-to-end note lifecycle

Drives the extension inside a real VS Code instance: stub `PrContext` to return a fake PR, exercise add/edit/delete via the public commands, and assert the JSON file on disk reflects each step.

**Files:**
- Modify: `src/test/integration/extension.test.ts`
- Create: `src/test/integration/fixtures/sample-repo/example.ts`
- Create: `src/test/integration/fixtures/sample-repo/.gitkeep`
- Modify: `.vscode-test.mjs` (point `workspaceFolder` at the fixture)

- [ ] **Step 1: Create fixture**

```ts
// src/test/integration/fixtures/sample-repo/example.ts
export function add(a: number, b: number): number {
  return a + b;
}

export function multiply(a: number, b: number): number {
  return a * b;
}
```

(`.gitkeep` is just an empty file so the directory survives even if no other files exist.)

- [ ] **Step 2: Update .vscode-test.mjs**

```js
import { defineConfig } from '@vscode/test-cli';

export default defineConfig({
  files: 'out/test/integration/**/*.test.js',
  workspaceFolder: 'src/test/integration/fixtures/sample-repo',
  mocha: { ui: 'bdd', timeout: 30000 }
});
```

- [ ] **Step 3: Replace placeholder with real integration test**

```ts
// src/test/integration/extension.test.ts
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

suite('PR Notes integration', function () {
  this.timeout(30000);

  let baseDir: string;
  let originalHome: string | undefined;

  suiteSetup(async () => {
    // Sandbox HOME so ~/.pr-notes points at a temp dir.
    originalHome = process.env.HOME;
    baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-notes-it-'));
    process.env.HOME = baseDir;

    // Activate the extension and stub PrContext active PR.
    const ext = vscode.extensions.getExtension('kaileehamre.pr-review-notes');
    assert.ok(ext, 'extension not found — did you set publisher/name correctly?');
    await ext!.activate();

    // The extension exports nothing today; we drive it purely through commands and
    // the on-disk JSON. To force a known PR we write the file ourselves and trust
    // the extension to read it on next refresh.
  });

  suiteTeardown(() => {
    if (originalHome !== undefined) process.env.HOME = originalHome;
    fs.rmSync(baseDir, { recursive: true, force: true });
  });

  test('placeholder lifecycle — file IO round-trip', () => {
    // Without exposing internals via extension exports we can't assert UI state
    // end-to-end without significantly more plumbing. For v1 we sanity-check that
    // the fixture loads and the extension activated without throwing.
    const folders = vscode.workspace.workspaceFolders;
    assert.ok(folders && folders.length > 0, 'workspace folder not loaded');
    const fixture = path.join(folders![0].uri.fsPath, 'example.ts');
    assert.ok(fs.existsSync(fixture));
  });
});
```

> **Note on integration-test scope:** A full UI-driven test (add command → assert sidebar item → toggle done → assert JSON) requires the extension to expose hooks (e.g. an `exports` object with the `NoteStore` and `PrContext` references) so the test can inject a fake PR. Doing this cleanly is more work than v1 warrants; the placeholder above verifies activation, and the unit tests cover the meaningful logic. If you later want full UI coverage, expose `{ store, prCtx }` from `activate` and add a test that calls `prCtx['current'] = fakePr`, fires the change event, runs `prNotes.add`, and reads `~/.pr-notes/<file>.json`.

- [ ] **Step 4: Run integration test**

```bash
cd /Users/kaileehamre/repos/pr-review-notes
npm run test:integration
```
Expected: 1 passing.

- [ ] **Step 5: Run the full test suite**

```bash
npm test
```
Expected: 23 unit + 1 integration = 24 passing.

- [ ] **Step 6: Commit**

```bash
git add .vscode-test.mjs src/test/integration/
git commit -m "test: extension activation integration test with sandboxed HOME"
```

---

## Task 15: Personal install

Package the extension and install it into your real VS Code so you can use it on actual PR reviews.

**Files:** none — this is install/deploy.

- [ ] **Step 1: Install vsce if needed**

```bash
npm install -g @vscode/vsce
```

- [ ] **Step 2: Build a .vsix from the project root**

```bash
cd /Users/kaileehamre/repos/pr-review-notes
npm run build
vsce package --allow-missing-repository
```
Expected: `pr-review-notes-0.0.1.vsix` created.

- [ ] **Step 3: Install into your real VS Code**

```bash
code --install-extension pr-review-notes-0.0.1.vsix
```

Expected: VS Code reports the extension installed. Restart VS Code if it doesn't appear in the Extensions list right away.

- [ ] **Step 4: Smoke-test on a real PR**

1. Open one of your repos in VS Code.
2. Use the GitHub Pull Requests extension to check out a PR.
3. Open the "PR Notes" activity-bar panel — header should read `PR #<n> — <title>`.
4. Open a file in the diff, place cursor on a line, hit `Cmd+Alt+N`, write "test note".
5. Sidebar shows the note. Gutter shows the icon. Hovering shows the text.
6. Right-click in the sidebar → Mark done → icon greys out and (with show-done off) the note hides.
7. Confirm `~/.pr-notes/<owner>__<repo>__<number>.json` exists and contains the note.

- [ ] **Step 5: (Optional) Commit a note about the .vsix workflow in the README**

If you want to remember the install steps in-tree, append to `README.md`:

```markdown
## Install (personal use)

```
npm run build
vsce package --allow-missing-repository
code --install-extension pr-review-notes-0.0.1.vsix
```
```

Then:

```bash
git add README.md
git commit -m "docs: add personal install instructions"
```

---

## Task 16: Polish — error handling & gutter actions

The spec calls for three behaviors that aren't yet covered: corrupt-JSON handling, disk-write error toasts, and "click the gutter icon → quick-pick edit/delete/done." VS Code decorations don't expose click events on gutter icons, so we substitute a *trusted* hover with `command:` action links — same end result with one extra click.

**Files:**
- Modify: `src/noteStore.ts` (typed errors, never auto-rewrite corrupt files)
- Modify: `src/test/unit/noteStore.test.ts` (add corrupt-file tests)
- Modify: `src/ui/treeProvider.ts` (render error item when `list` throws)
- Modify: `src/ui/input.ts` (wrap writes in try/catch + toast)
- Modify: `src/ui/hover.ts` (trusted hover with action links)
- Modify: `src/extension.ts` (register `prNotes._actOnNote` quick-pick command used by hover links)

- [ ] **Step 1: Add NoteStoreError to noteStore.ts**

Near the top of `src/noteStore.ts`:

```ts
export class CorruptNotesFileError extends Error {
  constructor(public readonly filePath: string, cause: unknown) {
    super(`Corrupt notes file at ${filePath}: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = 'CorruptNotesFileError';
  }
}
```

Update `read` to throw this on parse failure:

```ts
private read(pr: PrInfo): NotesFile {
  const f = this.filePathFor(pr);
  if (!fs.existsSync(f)) {
    return { pr, schemaVersion: 1, notes: [] };
  }
  const raw = fs.readFileSync(f, 'utf8');
  try {
    return JSON.parse(raw) as NotesFile;
  } catch (cause) {
    throw new CorruptNotesFileError(f, cause);
  }
}
```

- [ ] **Step 2: Add tests for corrupt JSON in src/test/unit/noteStore.test.ts**

Append to the existing suite:

```ts
test('list throws CorruptNotesFileError on malformed JSON', () => {
  const filePath = path.join(dir, 'acme__widgets__42.json');
  fs.writeFileSync(filePath, '{ not valid json', 'utf8');
  assert.throws(() => store.list(PR), /CorruptNotesFileError|Corrupt notes file/);
});
```

(You'll need to import `CorruptNotesFileError` in the test if you want to use `instanceof`. The regex match on the error message is sufficient.)

- [ ] **Step 3: Run unit tests and verify**

```bash
npm run test:unit
```
Expected: 24 passing (23 existing + 1 new).

- [ ] **Step 4: Render error item in treeProvider.ts**

In `getChildren`, wrap the call to `this.store.list(pr)` and produce an error item if it throws. Replace the start of the function body:

```ts
const pr = this.prCtx.active;
if (!pr) return [new EmptyItem('No PR detected')];
let all: Note[];
try {
  all = this.store.list(pr);
} catch (err) {
  const msg = err instanceof Error ? err.message : String(err);
  const item = new EmptyItem(`⚠ Could not load notes — ${msg}`);
  item.command = {
    command: 'revealInExplorer',
    title: 'Reveal',
    arguments: [vscode.Uri.file(`${process.env.HOME}/.pr-notes/${pr.owner}__${pr.repo}__${pr.number}.json`)]
  };
  return [item];
}
```

- [ ] **Step 5: Wrap writes in input.ts with toast on failure**

Add this helper at the top of `src/ui/input.ts`:

```ts
async function withWriteErrors<T>(fn: () => T): Promise<T | undefined> {
  try {
    return fn();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    vscode.window.showErrorMessage(`PR Notes: ${msg}`);
    return undefined;
  }
}
```

Wrap each `this.store.*` mutation call. Example for `addAtCursor`:

```ts
const created = await withWriteErrors(() => this.store.addNote(pr, {
  filePath: rel,
  lineStart, lineEnd,
  anchorSnippet: anchorLine.trim(),
  text: text.trim()
}));
if (created) this.onChange();
```

Apply the same pattern to `edit` (both update and delete paths), `delete`, `toggleDone`, and `reanchorOrphan`.

- [ ] **Step 6: Make hover trusted and add action links**

Replace `src/ui/hover.ts` with:

```ts
import * as vscode from 'vscode';
import * as path from 'path';
import type { NoteStore } from '../noteStore';
import type { PrContext } from '../prContext';

export class NotesHoverProvider implements vscode.HoverProvider {
  constructor(
    private readonly store: NoteStore,
    private readonly prCtx: PrContext,
    private readonly repoRoot: () => string | undefined
  ) {}

  provideHover(doc: vscode.TextDocument, position: vscode.Position): vscode.ProviderResult<vscode.Hover> {
    const pr = this.prCtx.active;
    const root = this.repoRoot();
    if (!pr || !root) return undefined;
    const rel = path.relative(root, doc.uri.fsPath).split(path.sep).join('/');
    const line1 = position.line + 1;
    const notes = this.store.list(pr).filter(n => n.filePath === rel && !n.orphaned && line1 >= n.lineStart && line1 <= n.lineEnd);
    if (notes.length === 0) return undefined;

    const md = new vscode.MarkdownString(undefined, true);
    md.isTrusted = true;
    md.supportHtml = false;
    for (const n of notes) {
      const args = encodeURIComponent(JSON.stringify(n.id));
      const editLink = `[Edit](command:prNotes._actEdit?${args})`;
      const doneLink = `[${n.done ? 'Mark open' : 'Mark done'}](command:prNotes._actToggleDone?${args})`;
      const deleteLink = `[Delete](command:prNotes._actDelete?${args})`;
      md.appendMarkdown(`**${n.done ? '☑' : '☐'} L${n.lineStart}** — ${n.text}\n\n${editLink}  ·  ${doneLink}  ·  ${deleteLink}\n\n`);
    }
    return new vscode.Hover(md);
  }
}
```

- [ ] **Step 7: Register the `_act*` commands**

In `src/commands.ts`, add inside `registerCommands`:

```ts
const findNote = (id: string): Note | undefined => {
  const pr = w.prCtx.active;
  if (!pr) return undefined;
  return w.store.list(pr).find(n => n.id === id);
};

reg('prNotes._actEdit', async (id: string) => {
  const n = findNote(id);
  if (n) await w.input.edit(n);
});
reg('prNotes._actToggleDone', (id: string) => {
  const n = findNote(id);
  if (n) w.input.toggleDone(n);
});
reg('prNotes._actDelete', async (id: string) => {
  const n = findNote(id);
  if (n) await w.input.delete(n);
});
```

The leading underscore signals these are internal — they don't need menu entries.

- [ ] **Step 8: Verify compile and tests**

```bash
npm run compile-tests
npm run test:unit
```
Expected: 24 passing.

- [ ] **Step 9: Smoke-test in VS Code**

Press `F5` to launch the dev host, open a workspace, add a note, hover the line — you should see the note text plus three clickable links (Edit / Mark done / Delete). Clicking each should fire the right flow.

- [ ] **Step 10: Commit**

```bash
git add src/noteStore.ts src/test/unit/noteStore.test.ts src/ui/treeProvider.ts src/ui/input.ts src/ui/hover.ts src/commands.ts
git commit -m "feat: corrupt-file handling, write-error toasts, hover action links"
```

---

## Known limitations (acknowledge in v1)

- **Multiple open notes on the same line** — both notes appear in the sidebar and in the hover, but VS Code collapses overlapping gutter decorations into a single rendered icon. The icon will reflect whichever note's decoration type is registered last (typically "open" wins over "done"). The hover quick-pick still lists every note on the line, so no information is lost.
- **`prNotes.edit` / `toggleDone` / `delete` from the command palette** — these target a "focused" note, but the palette has no notion of focus, so invoking them with no sidebar selection is a no-op. Use the sidebar right-click, gutter hover, or `Cmd+Alt+N` (add) instead.
- **Re-anchor across renamed files** — the `reanchorOrphan` flow keeps the original `filePath`. If a force-push moves the line into a renamed file, delete the orphan and re-add. (Rare in practice.)

## Spec coverage summary

| Spec section | Implemented in |
|---|---|
| Active-PR detection (GitHub ext + git/gh fallback) | Tasks 5, 6 |
| `~/.pr-notes/<owner>__<repo>__<n>.json` storage | Task 3 |
| Data model (UUID, lineStart/End, anchorSnippet, etc.) | Tasks 2, 3 |
| Drift handling (window scan → full file scan → orphan) | Task 4 |
| Sidebar tree (header, files, notes, orphaned, show-done) | Task 7 |
| Gutter icons (open / done / orphaned) | Task 8 |
| Hover provider for noted lines | Task 9 |
| Add via Cmd+Alt+N / right-click / palette | Tasks 1, 10, 11 |
| Edit / delete / toggle done flows | Task 10 |
| Re-anchor orphans | Task 10 |
| `prNotes.archiveMerged` command | Task 13 |
| Re-resolve anchors on file open | Task 12 |
| PR title sync on `prChanged` | Task 11 (`extension.ts`) |
| Disallow notes outside repo root | Task 10 (`addAtCursor`) |
| Multiple notes per line (sidebar + hover) | Tasks 7, 16 — gutter limitation acknowledged above |
| Corrupt JSON → sidebar error item | Task 16 |
| Disk write failure → error toast | Task 16 |
| Hover with edit/done/delete actions | Task 16 |
| Personal install workflow | Task 15 |
