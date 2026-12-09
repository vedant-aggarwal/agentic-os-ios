// Resumable chunked upload (contract: 8 MiB chunks, resume from the server offset on 409).
import { File, FileMode } from 'expo-file-system';
import * as store from './store';
import { ApiError, request } from './net';
import type { Item } from './types';

export type UploadInput = {
  uri: string;
  name: string;
  mime: string;
  size?: number | null;
  targetId: string;
  mode?: string;
  note?: string | null;
  account?: string | null;
  process?: string;
  dontMake?: boolean;
};

export type UploadResult = { file: { name: string; size: number; sha256: string }; item: Item };

const DEFAULT_CHUNK = 8 * 1024 * 1024;

export async function uploadFile(input: UploadInput, onProgress: (sent: number, total: number) => void, signal?: { cancelled: boolean }) {
  const file = new File(input.uri);
  const size = input.size || file.size || 0;
  if (!size) throw new Error(`${input.name} is empty or unreadable`);
  const key = `${input.targetId}|${input.uri}|${size}`;

  // Resume a recorded upload if the PC still has it; otherwise start one.
  let uploadId = await store.getUploadId(key);
  let offset = 0;
  let chunkSize = DEFAULT_CHUNK;
  if (uploadId) {
    try {
      const s = await request<{ uploadId: string; offset: number; size: number; status: string }>(`/upload/${uploadId}`);
      if (s.size === size && s.status !== 'complete' && s.status !== 'failed') offset = s.offset;
      else uploadId = null;
    } catch {
      uploadId = null;
    }
  }
  if (!uploadId) {
    const init = await request<{ uploadId: string; chunkSize: number; offset: number }>('/upload/init', {
      json: {
        targetId: input.targetId,
        name: input.name,
        size,
        mime: input.mime || 'application/octet-stream',
        mode: input.mode,
        note: input.note || undefined,
        account: input.account || undefined,
        process: input.process,
        dontMake: input.dontMake,
      },
    });
    uploadId = init.uploadId;
    offset = init.offset || 0;
    if (init.chunkSize) chunkSize = Math.min(init.chunkSize, DEFAULT_CHUNK);
    await store.setUploadId(key, uploadId);
  }

  const handle = file.open(FileMode.ReadOnly);
  try {
    let conflicts = 0;
    onProgress(offset, size);
    while (offset < size) {
      if (signal?.cancelled) throw new Error('Upload stopped');
      handle.offset = offset;
      const bytes = await handle.readBytes(Math.min(chunkSize, size - offset));
      if (!bytes.length) throw new Error('Could not read the file');
      try {
        const res = await request<{ offset: number }>(`/upload/${uploadId}?offset=${offset}`, {
          method: 'PUT',
          bytes,
          timeout: 180_000,
        });
        offset = res.offset;
        conflicts = 0;
      } catch (e) {
        if (e instanceof ApiError && e.status === 409 && typeof e.body?.offset === 'number' && conflicts < 5) {
          offset = e.body.offset; // the server's confirmed offset: resume from it
          conflicts++;
          continue;
        }
        throw e;
      }
      onProgress(offset, size);
    }
  } finally {
    handle.close();
  }

  const done = await request<UploadResult>(`/upload/${uploadId}/complete`, { method: 'POST', timeout: 120_000 });
  await store.setUploadId(key, null);
  return done;
}
