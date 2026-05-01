import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

suite('PR Notes integration', function () {
  this.timeout(30000);

  let baseDir: string;
  let originalHome: string | undefined;

  suiteSetup(async () => {
    // Sandbox HOME so ~/.pr-notes points at a temp dir.
    originalHome = process.env.HOME;
    baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-notes-it-'));
    process.env.HOME = baseDir;

    const ext = vscode.extensions.getExtension('kaileehamre.pr-review-notes');
    assert.ok(ext, 'extension not found — did you set publisher/name correctly?');
    await ext!.activate();
  });

  suiteTeardown(() => {
    if (originalHome !== undefined) process.env.HOME = originalHome;
    fs.rmSync(baseDir, { recursive: true, force: true });
  });

  test('extension activates and fixture loads', () => {
    const folders = vscode.workspace.workspaceFolders;
    assert.ok(folders && folders.length > 0, 'workspace folder not loaded');
    const fixture = path.join(folders![0].uri.fsPath, 'example.ts');
    assert.ok(fs.existsSync(fixture));
  });
});
