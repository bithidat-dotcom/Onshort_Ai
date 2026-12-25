import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeBaseUrl, resolveApiUrl, resolveWsUrl } from './apiConfig';

test('normalizeBaseUrl strips trailing slashes and rejects non-http protocols', () => {
  assert.equal(normalizeBaseUrl('https://api.onshort.app///'), 'https://api.onshort.app');
  assert.equal(normalizeBaseUrl('http://localhost:3000/'), 'http://localhost:3000');
  assert.equal(normalizeBaseUrl('ftp://bad.example.com'), '');
  assert.equal(normalizeBaseUrl('   '), '');
});

test('resolveApiUrl leaves absolute URLs unchanged and prefixes relative routes cleanly', () => {
  assert.equal(resolveApiUrl('https://cdn.example.com/v.mp4', 'https://api.onshort.app'), 'https://cdn.example.com/v.mp4');
  assert.equal(resolveApiUrl('blob:https://onshort.app/1234', 'https://api.onshort.app'), 'blob:https://onshort.app/1234');
  assert.equal(resolveApiUrl('/api/library', 'https://api.onshort.app/'), 'https://api.onshort.app/api/library');
  assert.equal(resolveApiUrl('api/health', ''), '/api/health');
});

test('resolveWsUrl uses wss/ws from configured base or browser location', () => {
  assert.equal(resolveWsUrl('/ws', 'https://backend.onshort.app'), 'wss://backend.onshort.app/ws');
  assert.equal(resolveWsUrl('/ws', 'http://localhost:3000'), 'ws://localhost:3000/ws');
  assert.equal(
    resolveWsUrl('/ws', '', { protocol: 'https:', host: 'onshortdub.vercel.app' }),
    'wss://onshortdub.vercel.app/ws'
  );
  assert.equal(
    resolveWsUrl('/ws', '', { protocol: 'http:', host: 'localhost:3000' }),
    'ws://localhost:3000/ws'
  );
});
