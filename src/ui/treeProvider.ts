import * as vscode from 'vscode';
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
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly store: NoteStore, private readonly prCtx: PrContext) {
    this.disposables.push(prCtx.onDidChange(() => this.refresh()));
  }

  dispose(): void {
    this.disposables.forEach(d => d.dispose());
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
    let all: Note[];
    try {
      all = this.store.list(pr);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return [new EmptyItem(`⚠ Could not load notes — ${msg}`)];
    }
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
