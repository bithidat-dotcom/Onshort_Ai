export type UploadJobStatus = 'queued' | 'uploading' | 'completed' | 'failed';

export interface UploadJobRecord {
  id: string;
  title: string;
  category: 'movie' | 'kdrama' | 'short' | 'upload';
  visibility: 'public' | 'private';
  aspectRatio: '16:9' | '9:16';
  targetLanguageCode: string;
  targetLanguageName: string;
  sfxPreset: string;
  ownerName: string;
  fileName: string;
  fileType: string;
  fileSizeBytes: number;
  status: UploadJobStatus;
  progressPercent: number;
  errorMessage?: string;
  createdAt: number;
  updatedAt: number;
}

export interface StoredUploadJob extends UploadJobRecord {
  fileBlob: Blob;
}

export function createUploadJobId(now = Date.now(), rand = Math.random()): string {
  return `up_${now.toString(36)}_${rand.toString(36).slice(2, 7)}`;
}

export function sortUploadJobs(jobs: UploadJobRecord[]): UploadJobRecord[] {
  return [...jobs].sort((a, b) => a.createdAt - b.createdAt);
}

export function getResumableUploadJobs(jobs: UploadJobRecord[]): UploadJobRecord[] {
  return sortUploadJobs(jobs).filter(
    (j) => j.status === 'queued' || j.status === 'uploading'
  );
}

export function buildRetryJobUpdate(job: UploadJobRecord, now = Date.now()): UploadJobRecord {
  return {
    ...job,
    status: 'queued',
    progressPercent: 0,
    errorMessage: undefined,
    updatedAt: now,
  };
}
