import assert from 'node:assert/strict';
import test from 'node:test';
import { displayUnit } from '../lib/units.mjs';

test('English UI localizes common catalog units; Polish keeps catalog spelling', () => {
  assert.equal(displayUnit('szt.', 'en'), 'pcs');
  assert.equal(displayUnit('szt.', 'pl'), 'szt.');
  assert.equal(displayUnit('worek', 'en'), 'bag');
  assert.equal(displayUnit('litr', 'en'), 'l');
  assert.equal(displayUnit('custom', 'en'), 'custom');
});
