import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { execFile } from 'child_process';
import { promisify } from 'util';

const exec = promisify(execFile);

export async function archiveMerged(baseDir: string, repoRoot: string | undefined): Promise<void> {
  if (!repoRoot) {
    vscode.window.showWarningMessage('PR Notes: open a workspace folder before archiving.');
    return;
  }
  const archiveDir = path.join(baseDir, 'archive');
  fs.mkdirSync(archiveDir, { recursive: true });

  const files = fs.readdirSync(baseDir).filter(f => f.endsWith('.json'));
  let moved = 0;
  for (const f of files) {
    const m = /^(.+)__(.+)__(\d+)\.json$/.exec(f);
    if (!m) continue;
    const [, owner, repo, numStr] = m;
    const number = Number(numStr);
    try {
      const { stdout } = await exec('gh', ['pr', 'view', String(number), '--repo', `${owner}/${repo}`, '--json', 'state'], { cwd: repoRoot });
      const state = (JSON.parse(stdout).state ?? '').toUpperCase();
      if (state === 'MERGED' || state === 'CLOSED') {
        fs.renameSync(path.join(baseDir, f), path.join(archiveDir, f));
        moved++;
      }
    } catch {
      // Couldn't determine state — skip silently.
    }
  }
  vscode.window.showInformationMessage(`PR Notes: archived ${moved} file(s).`);
}
