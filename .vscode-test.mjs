import { defineConfig } from '@vscode/test-cli';

export default defineConfig({
  files: 'out/test/integration/**/*.test.js',
  workspaceFolder: 'src/test/integration/fixtures/sample-repo',
  mocha: { ui: 'tdd', timeout: 30000 }
});
