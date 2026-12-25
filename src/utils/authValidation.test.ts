import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAuthUsername, validateAuthCredentials } from './authValidation';

test('normalizeAuthUsername trims, lowercases, and converts spaces to underscores', () => {
  assert.equal(normalizeAuthUsername('  Alex Creator  '), 'alex_creator');
  assert.equal(normalizeAuthUsername('User.99-Pro'), 'user.99-pro');
});

test('validateAuthCredentials enforces username format and password length', () => {
  assert.equal(validateAuthCredentials('ab', 'secret').valid, false);
  assert.equal(validateAuthCredentials('bad!name', 'secret').valid, false);
  assert.equal(validateAuthCredentials('valid_user', '123').valid, false);

  const ok = validateAuthCredentials('Alex_Creator', 'pass1234');
  assert.equal(ok.valid, true);
  assert.equal(ok.username, 'alex_creator');
});
