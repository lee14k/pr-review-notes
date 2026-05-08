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
    private readonly repoRoot: (doc?: vscode.TextDocument) => string | undefined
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
    const root = this.repoRoot(editor.document);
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
