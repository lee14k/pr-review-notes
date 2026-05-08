import * as vscode from 'vscode';
import * as path from 'path';
import type { NoteStore } from '../noteStore';
import type { PrContext } from '../prContext';

export class NotesHoverProvider implements vscode.HoverProvider {
  constructor(
    private readonly store: NoteStore,
    private readonly prCtx: PrContext,
    private readonly repoRoot: (doc?: vscode.TextDocument) => string | undefined
  ) {}

  provideHover(doc: vscode.TextDocument, position: vscode.Position): vscode.ProviderResult<vscode.Hover> {
    const pr = this.prCtx.active;
    const root = this.repoRoot(doc);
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
