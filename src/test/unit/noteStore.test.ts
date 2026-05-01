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

  test('list throws CorruptNotesFileError on malformed JSON', () => {
    const filePath = path.join(dir, 'acme__widgets__42.json');
    fs.writeFileSync(filePath, '{ not valid json', 'utf8');
    assert.throws(() => store.list(PR), /CorruptNotesFileError|Corrupt notes file/);
  });
});
