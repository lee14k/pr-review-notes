import * as assert from 'assert';
import { parseRepoFromRemote } from '../../prContext';

suite('parseRepoFromRemote', () => {
  test('parses https URL', () => {
    assert.deepStrictEqual(
      parseRepoFromRemote('https://github.com/acme/widgets.git'),
      { owner: 'acme', repo: 'widgets' }
    );
  });

  test('parses https URL without .git suffix', () => {
    assert.deepStrictEqual(
      parseRepoFromRemote('https://github.com/acme/widgets'),
      { owner: 'acme', repo: 'widgets' }
    );
  });

  test('parses ssh URL', () => {
    assert.deepStrictEqual(
      parseRepoFromRemote('git@github.com:acme/widgets.git'),
      { owner: 'acme', repo: 'widgets' }
    );
  });

  test('parses ssh URL without .git', () => {
    assert.deepStrictEqual(
      parseRepoFromRemote('git@github.com:acme/widgets'),
      { owner: 'acme', repo: 'widgets' }
    );
  });

  test('strips credentials from https URL', () => {
    assert.deepStrictEqual(
      parseRepoFromRemote('https://x-access-token:abc123@github.com/acme/widgets.git'),
      { owner: 'acme', repo: 'widgets' }
    );
  });

  test('returns null for non-GitHub URL', () => {
    assert.strictEqual(parseRepoFromRemote('https://gitlab.com/acme/widgets.git'), null);
  });

  test('returns null for malformed input', () => {
    assert.strictEqual(parseRepoFromRemote(''), null);
    assert.strictEqual(parseRepoFromRemote('garbage'), null);
  });
});
