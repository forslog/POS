import assert from 'node:assert/strict';
import test from 'node:test';

import { calculateAndroidVersionCode, patchAndroidVersion } from './android-version.mjs';

test('uses the same semantic versionCode for release and debug builds', () => {
  assert.equal(calculateAndroidVersionCode('1.0.0'), 1_000_000);
  assert.equal(calculateAndroidVersionCode('1.0.10'), 1_000_010);
  assert.equal(calculateAndroidVersionCode('v1.0.11-beta.1'), 1_000_011);
  assert.equal(calculateAndroidVersionCode('2.3.4'), 2_003_004);
});

test('rejects invalid or ambiguous semantic versions', () => {
  assert.throws(() => calculateAndroidVersionCode('1.1000.0'), /hors plage/);
  assert.throws(() => calculateAndroidVersionCode('1.0.1000'), /hors plage/);
  assert.throws(() => calculateAndroidVersionCode('1.0'), /invalide/);
  assert.throws(() => calculateAndroidVersionCode('0.0.0'), /hors limite/);
});

test('patches Groovy Android versionCode and versionName', () => {
  const input = 'defaultConfig {\n        versionCode 1\n        versionName "1.0.0"\n    }';
  const output = patchAndroidVersion(input, '1.0.10', calculateAndroidVersionCode('1.0.10'));
  assert.match(output, /versionCode 1000010/);
  assert.match(output, /versionName "1.0.10"/);
});

test('supports Gradle assignment syntax', () => {
  const input = 'versionCode = 7\nversionName = "1.0.7"';
  const output = patchAndroidVersion(input, '1.2.3', calculateAndroidVersionCode('1.2.3'));
  assert.match(output, /versionCode = 1002003/);
  assert.match(output, /versionName = "1.2.3"/);
});

test('fails closed if versionCode is absent', () => {
  assert.throws(
    () => patchAndroidVersion('versionName "1.0.0"', '1.0.1', 1_000_001),
    /versionCode.*introuvable/,
  );
});

test('fails closed if versionName is absent', () => {
  assert.throws(
    () => patchAndroidVersion('versionCode 1', '1.0.1', 1_000_001),
    /versionName.*introuvable/,
  );
});

test('rejects invalid Android version codes', () => {
  assert.throws(() => patchAndroidVersion('versionCode 1\nversionName "1.0"', '1.0.1', 0), /hors limite/);
});
