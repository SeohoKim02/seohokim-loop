import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { agentStatusLabels, effortLabels, failureMessages, permissionLabels, verdictLabels } from '../src/domain/agent-loop.ts';
import { en } from '../src/ui/i18n-en.ts';

const korean = /[가-힣]/;
test('every Korean text the screen passes to t() has an English version', () => {
  const files = ['src/App.tsx', ...readdirSync('src/ui').filter((name) => /\.tsx?$/.test(name) && !name.startsWith('i18n')).map((name) => `src/ui/${name}`)];
  const keys = new Set<string>();
  for (const file of files) for (const [, key] of readFileSync(file, 'utf8').matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)) keys.add(key!.replace(/\\'/g, "'").replace(/\\n/g, '\n'));
  for (const labels of [agentStatusLabels, effortLabels, failureMessages, verdictLabels, ...Object.values(permissionLabels)]) for (const label of Object.values(labels)) keys.add(label);
  const missing = [...keys].filter((key) => korean.test(key) && !en[key]);
  assert.deepEqual(missing, []);
});
test('an English text keeps every placeholder of its Korean original and contains no Korean', () => {
  for (const [key, value] of Object.entries(en)) {
    assert.deepEqual([...value.matchAll(/\{\d\}/g)].map(([hole]) => hole).sort(), [...key.matchAll(/\{\d\}/g)].map(([hole]) => hole).sort(), key);
    assert.ok(!korean.test(value), key);
  }
});
