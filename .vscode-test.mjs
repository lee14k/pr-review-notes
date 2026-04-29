import { defineConfig } from '@vscode/test-cli';

export default defineConfig({
  files: 'out/test/integration/**/*.test.js',
  workspaceFolder: '.vscode-test/sandbox',
  mocha: { ui: 'bdd', timeout: 20000 }
});
