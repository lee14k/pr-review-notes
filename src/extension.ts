import * as vscode from 'vscode';
import * as path from 'path';
import * as os from 'os';
import { NoteStore, resolveAnchor } from './noteStore';
import { PrContext } from './prContext';
import { NotesTreeProvider } from './ui/treeProvider';
import { DecorationManager } from './ui/decorations';
import { NotesHoverProvider } from './ui/hover';
import { NoteInput } from './ui/input';
import { registerCommands } from './commands';
import type { PrInfo } from './types';

let prCtx: PrContext | undefined;
let decos: DecorationManager | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const baseDir = path.join(os.homedir(), '.pr-notes');
  const store = new NoteStore(baseDir);
  prCtx = new PrContext();

  const repoRoot = (doc?: vscode.TextDocument): string | undefined => {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders || folders.length === 0) return undefined;
    if (doc) {
      const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
      if (folder) return folder.uri.fsPath;
    }
    // Fall back to the active editor's folder
    const active = vscode.window.activeTextEditor;
    if (active) {
      const folder = vscode.workspace.getWorkspaceFolder(active.document.uri);
      if (folder) return folder.uri.fsPath;
    }
    // Last resort: the first folder
    return folders[0].uri.fsPath;
  };

  const tree = new NotesTreeProvider(store, prCtx);
  const treeView = vscode.window.createTreeView('prNotes.tree', { treeDataProvider: tree });
  context.subscriptions.push(treeView, { dispose: () => tree.dispose() });

  decos = new DecorationManager(context.extensionUri, store, prCtx, repoRoot);

  const hover = new NotesHoverProvider(store, prCtx, repoRoot);
  context.subscriptions.push(vscode.languages.registerHoverProvider({ scheme: 'file' }, hover));

  const input = new NoteInput(store, prCtx, repoRoot, () => {
    tree.refresh();
    decos?.applyAll();
  });

  registerCommands(context, { store, prCtx, tree, decos, input, repoRoot, archiveBaseDir: baseDir });

  const reanchorOnOpen = (doc: vscode.TextDocument) => {
    const pr = prCtx?.active;
    const root = repoRoot(doc);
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
    }
    // Re-apply decorations for any visible editor showing this document.
    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document.uri.toString() === doc.uri.toString()) decos?.applyTo(editor);
    }
  };

  // Re-anchor notes when files open or change.
  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(reanchorOnOpen),
    vscode.workspace.onDidChangeTextDocument(e => {
      if (changeCouldAffectAnchors(e, store, prCtx?.active, repoRoot(e.document))) {
        reanchorOnOpen(e.document);
      }
    }),
  );

  // Keep PR title in sync.
  context.subscriptions.push(
    prCtx.onDidChange(pr => { if (pr) store.updatePrTitle(pr, pr.title); })
  );

  await prCtx.start();

  // Re-anchor notes for any documents already open at activation.
  for (const editor of vscode.window.visibleTextEditors) {
    reanchorOnOpen(editor.document);
  }
}

export function deactivate(): void {
  prCtx?.dispose();
  decos?.dispose();
}

function changeCouldAffectAnchors(
  e: vscode.TextDocumentChangeEvent,
  store: NoteStore,
  pr: PrInfo | undefined,
  root: string | undefined
): boolean {
  if (!pr || !root) return false;
  if (e.document.uri.scheme !== 'file') return false;
  const rel = path.relative(root, e.document.uri.fsPath).split(path.sep).join('/');
  if (rel.startsWith('..')) return false;
  let notes;
  try { notes = store.list(pr); } catch { return false; }
  const fileNotes = notes.filter(n => n.filePath === rel);
  if (fileNotes.length === 0) return false;
  for (const change of e.contentChanges) {
    const shiftsLines = change.text.includes('\n')
      || change.range.start.line !== change.range.end.line;
    const startLine1 = change.range.start.line + 1;
    const endLine1 = change.range.end.line + 1;
    for (const n of fileNotes) {
      const overlapsNote = startLine1 <= n.lineEnd && endLine1 >= n.lineStart;
      const aboveNote = endLine1 < n.lineStart;
      if (overlapsNote) return true;
      if (shiftsLines && aboveNote) return true;
    }
  }
  return false;
}
