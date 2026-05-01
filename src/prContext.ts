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
  // Strip embedded credentials before matching https://github.com/
  const stripped = url.replace(/^(https?:\/\/)[^@/]+@/, '$1');
  const https = /^https?:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(stripped);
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
    if (typeof parsed.number !== 'number' || typeof parsed.title !== 'string') return null;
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

  dispose(): void {
    this.extDisposable?.dispose();
    this.emitter.dispose();
  }
}

function prInfoEqual(a: PrInfo | undefined, b: PrInfo | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.owner === b.owner && a.repo === b.repo && a.number === b.number && a.title === b.title;
}
