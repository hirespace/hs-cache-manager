import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkVersion } from './publish-check.mjs';

const published = ['6.176.0', '7.16.0', '8.2.0', '8.10.0-beta.1', '7.9.0'];

test('refuses a version already published', () => {
  assert.throws(() => checkVersion(published, '8.2.0'), /already published/);
  assert.throws(() => checkVersion('7.16.0', '7.16.0'), /already published/);
});

test('refuses anything but X.Y.Z', () => {
  assert.throws(() => checkVersion(published, '8.2'), /not X\.Y\.Z/);
  assert.throws(() => checkVersion(published, '8.2.1-beta.0'), /not X\.Y\.Z/);
  assert.throws(() => checkVersion(published, ''), /not X\.Y\.Z/);
});

test('a version above every release is the newest, compared numerically', () => {
  assert.equal(checkVersion(published, '8.2.1'), true);
  assert.equal(checkVersion(['6.9.0'], '6.10.0'), true);
  assert.equal(checkVersion('13.2.0', '13.3.0'), true);
});

test('a backport below the highest release is not the newest; betas are ignored', () => {
  assert.equal(checkVersion(published, '7.16.1'), false);
  assert.equal(checkVersion(published, '6.176.1'), false);
  assert.equal(checkVersion(['8.2.0', '9.0.0-beta.1'], '8.3.0'), true);
});

test('refuses to call a version newest when the registry list is empty', () => {
  assert.throws(() => checkVersion([], '1.0.0'), /No published release/);
});
