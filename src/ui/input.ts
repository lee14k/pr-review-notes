import * as vscode from 'vscode';
import * as path from 'path';
import type { NoteStore } from '../noteStore';
import type { PrContext } from '../prContext';
import type { Note } from '../types';

async function withWriteErrors<T>(fn: () => T): Promise<T | undefined> {
  try {
    return fn();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    vscode.window.showErrorMessage(`PR Notes: ${msg}`);
    return undefined;
  }
}

export class NoteInput {
  constructor(
    private readonly store: NoteStore,
    private readonly prCtx: PrContext,
    private readonly repoRoot: (doc?: vscode.TextDocument) => string | undefined,
    private readonly onChange: () => void
  ) {}

  async addAtCursor(editor: vscode.TextEditor): Promise<void> {
    const pr = this.prCtx.active;
    if (!pr) {
      vscode.window.showWarningMessage('PR Notes: no active PR detected.');
      return;
    }
    const root = this.repoRoot(editor.document);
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

    const created = await withWriteErrors(() => this.store.addNote(pr, {
      filePath: rel,
      lineStart, lineEnd,
      anchorSnippet: anchorLine.trim(),
      text: text.trim()
    }));
    if (created) this.onChange();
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
      if (ok === 'Delete') {
        const ok2 = await withWriteErrors(() => { this.store.deleteNote(pr, note.id); return true as const; });
        if (ok2) this.onChange();
      } else {
        this.onChange();
      }
      return;
    }
    const updated = await withWriteErrors(() => this.store.updateNote(pr, note.id, { text: text.trim() }));
    if (updated) this.onChange();
  }

  async delete(note: Note): Promise<void> {
    const pr = this.prCtx.active;
    if (!pr) return;
    const ok = await vscode.window.showWarningMessage(
      'Delete this note?', { modal: true }, 'Delete'
    );
    if (ok === 'Delete') {
      const ok2 = await withWriteErrors(() => { this.store.deleteNote(pr, note.id); return true as const; });
      if (ok2) this.onChange();
    }
  }

  toggleDone(note: Note): void {
    const pr = this.prCtx.active;
    if (!pr) return;
    void withWriteErrors(() => { this.store.toggleDone(pr, note.id); return true as const; })
      .then(ok => { if (ok) this.onChange(); });
  }

  async reanchorOrphan(note: Note): Promise<void> {
    const pr = this.prCtx.active;
    if (!pr) return;
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      vscode.window.showWarningMessage('PR Notes: open the file and place cursor on the desired line first.');
      return;
    }
    const root = this.repoRoot(editor.document);
    if (!root) return;
    // For v1, keep filePath unchanged on re-anchor; only update lines and anchor.
    // (If file was renamed, user should delete + re-add.)
    const lineStart = editor.selection.start.line + 1;
    const lineEnd = editor.selection.end.line + 1;
    const anchorLine = editor.document.lineAt(editor.selection.start.line).text;
    const updated = await withWriteErrors(() => this.store.updateNote(pr, note.id, {
      lineStart, lineEnd,
      anchorSnippet: anchorLine.trim(),
      orphaned: false
    }));
    if (updated) this.onChange();
  }
}
