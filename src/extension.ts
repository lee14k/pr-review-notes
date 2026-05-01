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

  // Re-apply decorations when files open or the active editor changes.
  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(() => decos?.applyAll()),
    vscode.window.onDidChangeActiveTextEditor(e => e && decos?.applyTo(e)),
  );

  // Keep PR title in sync.
  prCtx.onDidChange(pr => { if (pr) store.updatePrTitle(pr, pr.title); });

  await prCtx.start();
  decos.applyAll();
}

export function deactivate(): void {
  prCtx?.dispose();
  decos?.dispose();
}
