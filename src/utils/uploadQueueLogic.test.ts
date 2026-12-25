import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRetryJobUpdate,
  createUploadJobId,
  getResumableUploadJobs,
  sortUploadJobs,
  type UploadJobRecord,
} from './uploadQueueLogic';

function makeJob(overrides: Partial<UploadJobRecord>): UploadJobRecord {
  return {
    id: 'up_1',
    title: 'Sample',
    category: 'short',
    visibility: 'public',
    aspectRatio: '9:16',
    targetLanguageCode: 'bn',
    targetLanguageName: 'Bengali',
    sfxPreset: 'none',
    ownerName: 'Alex',
    fileName: 'sample.mp4',
    fileType: 'video/mp4',
    fileSizeBytes: 1024,
    status: 'queued',
    progressPercent: 0,
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  };
}

test('sortUploadJobs orders oldest created jobs first', () => {
  const sorted = sortUploadJobs([
    makeJob({ id: 'b', createdAt: 300 }),
    makeJob({ id: 'a', createdAt: 100 }),
    makeJob({ id: 'c', createdAt: 200 }),
  ]);
  assert.deepEqual(
    sorted.map((j) => j.id),
    ['a', 'c', 'b']
  );
});

test('getResumableUploadJobs picks queued and interrupted uploading jobs only', () => {
  const resumable = getResumableUploadJobs([
    makeJob({ id: 'done', status: 'completed', createdAt: 1 }),
    makeJob({ id: 'uploading_crash', status: 'uploading', createdAt: 20 }),
    makeJob({ id: 'failed_job', status: 'failed', createdAt: 10 }),
    makeJob({ id: 'queued_job', status: 'queued', createdAt: 5 }),
  ]);
  assert.deepEqual(
    resumable.map((j) => j.id),
    ['queued_job', 'uploading_crash']
  );
});

test('buildRetryJobUpdate resets progress and errorMessage while updating timestamp', () => {
  const failed = makeJob({
    status: 'failed',
    progressPercent: 64,
    errorMessage: 'Network dropped',
    updatedAt: 100,
  });
  const retried = buildRetryJobUpdate(failed, 999);
  assert.equal(retried.status, 'queued');
  assert.equal(retried.progressPercent, 0);
  assert.equal(retried.errorMessage, undefined);
  assert.equal(retried.updatedAt, 999);
});

test('createUploadJobId generates prefixed unique identifiers', () => {
  const id = createUploadJobId(1700000000000, 0.123456);
  assert.ok(id.startsWith('up_'));
});
