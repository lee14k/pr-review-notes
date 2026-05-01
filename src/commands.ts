import * as vscode from 'vscode';
import * as path from 'path';
import type { NoteStore } from './noteStore';
import type { PrContext } from './prContext';
import type { NotesTreeProvider } from './ui/treeProvider';
import type { DecorationManager } from './ui/decorations';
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
    // Wired up in Task 13 (archive.ts). Until then this is a no-op.
    vscode.window.showInformationMessage('PR Notes: archiveMerged not yet implemented (Task 13).');
  });
}
