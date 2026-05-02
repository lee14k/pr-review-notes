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

let prCtx: PrContext | undefined;
let decos: DecorationManager | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const baseDir = path.join(os.homedir(), '.pr-notes');
  const store = new NoteStore(baseDir);
  prCtx = new PrContext();

  const repoRoot = () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

  const tree = new NotesTreeProvider(store, prCtx);
  const treeView = vscode.window.createTreeView('prNotes.tree', { treeDataProvider: tree });
  context.subscriptions.push(treeView, tree);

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
    }
    // Re-apply decorations for any visible editor showing this document.
    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document.uri.toString() === doc.uri.toString()) decos?.applyTo(editor);
    }
  };

  const reanchorOnChange = (e: vscode.TextDocumentChangeEvent) => {
    const pr = prCtx?.active;
    const root = repoRoot();
    if (!pr || !root || e.document.uri.scheme !== 'file') return;
    const rel = path.relative(root, e.document.uri.fsPath).split(path.sep).join('/');
    if (rel.startsWith('..')) return;
    const notes = store.list(pr).filter(n => n.filePath === rel);
    if (notes.length === 0) return;
    // Only run reanchor if any content change overlaps any noted line range.
    const overlaps = e.contentChanges.some(c =>
      notes.some(n => c.range.start.line + 1 <= n.lineEnd && c.range.end.line + 1 >= n.lineStart - 1)
    );
    if (!overlaps) return;
    reanchorOnOpen(e.document);
  };

  // Re-anchor notes when files open or change.
  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(reanchorOnOpen),
    vscode.workspace.onDidChangeTextDocument(reanchorOnChange),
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
