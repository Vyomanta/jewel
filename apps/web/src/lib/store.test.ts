import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  deleteStoreFile,
  hasStoreFile,
  listStoreFiles,
  readStoreFile,
  useBlobStorage,
  useSupabaseStorage,
  writeStoreFile,
} from './store';

describe('Supabase Storage backend in store.ts', () => {
  const origEnv = { ...process.env };
  const origFetch = globalThis.fetch;

  afterEach(() => {
    process.env = { ...origEnv };
    globalThis.fetch = origFetch;
    vi.restoreAllMocks();
  });

  it('activates Supabase Storage when SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set', async () => {
    process.env.SUPABASE_URL = 'https://demo.supabase.co/';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb-service-key';
    process.env.SUPABASE_STORAGE_BUCKET = 'jewel-artifacts';

    expect(useSupabaseStorage()).toBe(true);
    expect(useBlobStorage()).toBe(true);

    const calls: Array<{ url: string; method: string; headers: Record<string, string> }> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, method, headers });

      if (url.includes('/object/list/')) {
        return new Response(
          JSON.stringify([
            { name: 'job-1.json', id: 'id-1' },
            { name: 'chunks', id: null },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (method === 'GET' && headers.Range === 'bytes=0-0') {
        return new Response('a', { status: 206 });
      }
      if (method === 'GET') {
        return new Response('{"ok":true}', { status: 200 });
      }
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    await writeStoreFile('jobs/job-1.json', '{"ok":true}', 'application/json');
    const buf = await readStoreFile('jobs/job-1.json');
    const exists = await hasStoreFile('jobs/job-1.json');
    const listed = await listStoreFiles('jobs/');
    await deleteStoreFile('jobs/job-1.json');

    expect(buf.toString('utf8')).toBe('{"ok":true}');
    expect(exists).toBe(true);
    expect(listed).toEqual(['jobs/job-1.json']);
    expect(calls[0]!.url).toBe('https://demo.supabase.co/storage/v1/object/jewel-artifacts/jobs/job-1.json');
    expect(calls[0]!.headers['x-upsert']).toBe('true');
    expect(calls[4]!.method).toBe('DELETE');
  });
});
