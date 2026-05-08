import * as vscode from 'vscode';
import { execFile } from 'child_process';
import { promisify } from 'util';
import type { PrInfo } from './types';

const exec = promisify(execFile);

export type PrContextListener = (pr: PrInfo | undefined) => void;

let outputChannel: vscode.OutputChannel | undefined;
function log(msg: string): void {
  if (!outputChannel) outputChannel = vscode.window.createOutputChannel('PR Notes');
  outputChannel.appendLine(`[${new Date().toISOString()}] ${msg}`);
}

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
  private intervalDisposable?: vscode.Disposable;

  async start(): Promise<void> {
    await this.refresh();
    const ext = vscode.extensions.getExtension('GitHub.vscode-pull-request-github');
    if (!ext) { log('GitHub PR extension not present at start()'); }
    else if (!ext.isActive) {
      log('GitHub PR extension installed but not yet active; will read its exports if/when it activates');
    } else {
      const api: any = ext.exports;
      if (api?.onDidChangeActivePullRequest) {
        this.extDisposable = api.onDidChangeActivePullRequest(() => { void this.refresh(); });
        log('Subscribed to GitHub PR extension active-PR change events');
      } else {
        log('GitHub PR extension does not expose onDidChangeActivePullRequest; relying on activation refresh + fallback');
      }
    }
    // Poll once a minute for the GitHub PR extension waking up later.
    const interval = setInterval(() => { void this.refresh(); }, 60_000);
    this.intervalDisposable = { dispose: () => clearInterval(interval) };
  }

  private async fromGithubExtension(): Promise<PrInfo | undefined> {
    const ext = vscode.extensions.getExtension('GitHub.vscode-pull-request-github');
    if (!ext) { log('GitHub PR extension not installed'); return undefined; }
    if (!ext.isActive) {
      log('GitHub PR extension installed but not yet active; using fallback this round');
      return undefined;
    }
    const api: any = ext.exports;
    if (!api) { log('GitHub PR extension exports nothing'); return undefined; }
    const apiKeys = Object.keys(api).slice(0, 30).join(', ');
    log(`GitHub PR extension exports keys: ${apiKeys}`);
    if (typeof api.getActivePullRequest !== 'function') {
      log('GitHub PR extension does not expose getActivePullRequest(); falling back to gh CLI');
      return undefined;
    }
    let pr;
    try { pr = api.getActivePullRequest(); }
    catch (e) { log(`getActivePullRequest threw: ${e instanceof Error ? e.message : String(e)}`); return undefined; }
    if (!pr) { log('getActivePullRequest() returned no active PR'); return undefined; }
    const owner = pr.base?.repositoryCloneUrl?.owner;
    const repo = pr.base?.repositoryCloneUrl?.repositoryName;
    if (typeof owner !== 'string' || typeof repo !== 'string' || typeof pr.number !== 'number') {
      log(`Active PR shape mismatch — owner=${typeof owner} repo=${typeof repo} number=${typeof pr.number}`);
      return undefined;
    }
    log(`Active PR detected via GitHub PR extension: ${owner}/${repo}#${pr.number}`);
    return { owner, repo, number: pr.number, title: pr.title ?? '' };
  }

  private async fromFallback(): Promise<PrInfo | undefined> {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders || folders.length === 0) { log('Fallback: no workspace folder'); return undefined; }
    // Multi-root aware: prefer the active editor's folder, then iterate all folders looking for a PR.
    const active = vscode.window.activeTextEditor;
    const ordered: vscode.WorkspaceFolder[] = [];
    if (active) {
      const own = vscode.workspace.getWorkspaceFolder(active.document.uri);
      if (own) ordered.push(own);
    }
    for (const f of folders) if (!ordered.includes(f)) ordered.push(f);

    for (const folder of ordered) {
      const cwd = folder.uri.fsPath;
      const remote = await gitRemoteOriginUrl(cwd);
      if (!remote) { log(`Fallback in ${folder.name}: git remote get-url origin failed`); continue; }
      const parsed = parseRepoFromRemote(remote);
      if (!parsed) { log(`Fallback in ${folder.name}: remote URL not GitHub-shaped: ${remote}`); continue; }
      const pr = await ghPrView(cwd);
      if (!pr) { log(`Fallback in ${folder.name}: gh pr view returned nothing for ${parsed.owner}/${parsed.repo}`); continue; }
      log(`Fallback detected: ${parsed.owner}/${parsed.repo}#${pr.number} — ${pr.title} (folder: ${folder.name})`);
      return { owner: parsed.owner, repo: parsed.repo, number: pr.number, title: pr.title };
    }
    log('Fallback: no workspace folder produced an active PR');
    return undefined;
  }

  showOutput(): void {
    if (!outputChannel) outputChannel = vscode.window.createOutputChannel('PR Notes');
    outputChannel.show(true);
  }

  dispose(): void {
    this.extDisposable?.dispose();
    this.intervalDisposable?.dispose();
    this.emitter.dispose();
  }
}

function prInfoEqual(a: PrInfo | undefined, b: PrInfo | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.owner === b.owner && a.repo === b.repo && a.number === b.number && a.title === b.title;
}
