/**
 * Minimal vscode stub for unit tests.
 * Registered via mocha --require so modules that import 'vscode' at the top
 * level can be loaded in the plain Node/mocha environment.
 */

// EventEmitter minimal implementation
class EventEmitter<T> {
  private readonly listeners: Array<(e: T) => unknown> = [];

  readonly event = (listener: (e: T) => unknown) => {
    this.listeners.push(listener);
    return {
      dispose: () => {
        const i = this.listeners.indexOf(listener);
        if (i >= 0) this.listeners.splice(i, 1);
      }
    };
  };

  fire(data: T): void {
    for (const l of this.listeners) l(data);
  }

  dispose(): void {
    this.listeners.length = 0;
  }
}

const vscodeMock = {
  EventEmitter,
  workspace: {
    workspaceFolders: undefined as unknown,
  },
};

// Intercept Module.prototype.require so that require('vscode') returns our stub
// without needing to resolve the module to a real file path.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require('module') as { prototype: { require: (id: string) => unknown } };
const origRequire = Module.prototype.require;
Module.prototype.require = function (id: string) {
  if (id === 'vscode') return vscodeMock;
  // eslint-disable-next-line @typescript-eslint/no-unsafe-return
  return origRequire.call(this, id);
};
