import assert from 'node:assert/strict';
import test from 'node:test';

import { patchAndroidVersion } from './android-version.mjs';

test('patches Groovy Android versionCode and versionName', () => {
  const input = 'defaultConfig {\\n        versionCode 1\\n        versionName "1.0.0"\\n    }';
  const output = patchAndroidVersion(input, '1.0.10', 16);
  assert.match(output, /versionCode 16/);
  assert.match(output, /versionName "1.0.10"/);
});

test('supports Gradle assignment syntax', () => {
  const input = 'versionCode = 7\\nversionName = "1.0.7"';
  const output = patchAndroidVersion(input, '1.2.3', 123);
  assert.match(output, /versionCode = 123/);
  assert.match(output, /versionName = "1.2.3"/);
});

test('fails closed if versionCode is absent', () => {
  assert.throws(
    () => patchAndroidVersion('versionName "1.0.0"', '1.0.1', 2),
    /versionCode.*introuvable/,
  );
});

test('fails closed if versionName is absent', () => {
  assert.throws(
    () => patchAndroidVersion('versionCode 1', '1.0.1', 2),
    /versionName.*introuvable/,
  );
});

test('rejects invalid Android version codes', () => {
  assert.throws(() => patchAndroidVersion('versionCode 1\\nversionName "1.0"', '1.0.1', 0), /hors limite/);
});
