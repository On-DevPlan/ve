// apps/showcase/__tests__/github-show-store.test.ts —— 云端 store 的多端同步语义。
//
// 重点验证「读-合并-写」与错误区分:
//   1) KV 不存在(code 50)→ 空文档
//   2) 网络 / 5xx → 抛错(不能假装云端是空的,否则后续保存会覆盖云端)
//   3) save 先把云端文档读回来合并,再写回合并结果
//   4) 合并结果与云端一致时不产生写请求

// @vitest-environment jsdom

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { setBearerProvider } from '../src/api/http/request';
import type { GithubShowDoc } from '../src/api/components/github-show/types';
import { emptyDoc } from '../src/api/components/github-show/types';

const KV_KEY = 'github-show';

function buildDoc(overrides: Partial<GithubShowDoc> = {}): GithubShowDoc {
  return { ...emptyDoc('a@b.c', 1), ...overrides };
}

function makeRow(id: string, name: string, updatedAt: number) {
  return {
    id,
    repoUrl: `https://github.com/o/${id}`,
    name,
    highlights: '',
    insights: '',
    output: '',
    values: {},
    createdAt: 1,
    updatedAt,
  };
}

function mockJSON(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('createGithubShowStore', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    setBearerProvider(() => 'jwt-xyz');
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  async function loadModule() {
    return import('../src/api/components/github-show/createGithubShowStore');
  }

  it('load returns emptyDoc when the KV does not exist (code 50)', async () => {
    // 50 由包络给出:HTTP 200 + {code:50}
    global.fetch = vi.fn().mockResolvedValue(mockJSON(200, { code: 50, message: 'no default group' }));

    const { createGithubShowStore } = await loadModule();
    const doc = await createGithubShowStore().load();
    expect(doc.rows).toEqual([]);
    expect(doc.meta.schemaVersion).toBe('1.7.0');
  });

  it('load throws on a transport / server error instead of returning an empty doc', async () => {
    global.fetch = vi.fn().mockResolvedValue(mockJSON(500, { code: 500, message: 'boom' }));

    const { createGithubShowStore } = await loadModule();
    await expect(createGithubShowStore().load()).rejects.toBeTruthy();
  });

  it('save merges the remote doc before writing back', async () => {
    const remote = buildDoc({
      columns: [],
      rows: [makeRow('remote', 'remote-row', 100)],
      meta: { schemaVersion: '1.7.0', createdAt: 1, updatedAt: 100, authorEmail: 'a@b.c' },
    });
    const local = buildDoc({
      rows: [makeRow('local', 'local-row', 200)],
      meta: { schemaVersion: '1.7.0', createdAt: 1, updatedAt: 200, authorEmail: 'a@b.c' },
    });

    const requests: Array<{ method: string; body: unknown }> = [];
    global.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      requests.push({ method, body: init?.body });
      if (method === 'GET') {
        return mockJSON(200, { code: 0, data: { key: KV_KEY, value: JSON.stringify(remote) } });
      }
      return mockJSON(200, { code: 0, data: {} });
    });

    const { createGithubShowStore } = await loadModule();
    const written = await createGithubShowStore().save(local);

    // 合并结果同时包含两边
    expect(written.rows.map((r) => r.id).sort()).toEqual(['local', 'remote']);

    // 写请求只有一次(PUT / POST),body.value 是合并后的 JSON
    const writes = requests.filter((r) => r.method !== 'GET');
    expect(writes).toHaveLength(1);
    const body = writes[0].body as string;
    const payload = JSON.parse(body) as { key: string; value: string };
    expect(payload.key).toBe(KV_KEY);
    const saved = JSON.parse(payload.value) as GithubShowDoc;
    expect(saved.rows.map((r) => r.id).sort()).toEqual(['local', 'remote']);
  });

  it('save rejects when the write fails', async () => {
    const remote = buildDoc();
    const local = buildDoc({ rows: [makeRow('a', 'a', 200)] });
    global.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') {
        return mockJSON(200, { code: 0, data: { key: KV_KEY, value: JSON.stringify(remote) } });
      }
      return mockJSON(500, { code: 500, message: 'write boom' });
    });

    const { createGithubShowStore } = await loadModule();
    await expect(createGithubShowStore().save(local)).rejects.toBeTruthy();
  });

  it('does not write when the merged doc equals the remote doc', async () => {
    const remote = buildDoc({ rows: [makeRow('a', 'a', 100)] });
    const local = JSON.parse(JSON.stringify(remote)) as GithubShowDoc;

    const methods: string[] = [];
    global.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      methods.push(method);
      if (method === 'GET') {
        return mockJSON(200, { code: 0, data: { key: KV_KEY, value: JSON.stringify(remote) } });
      }
      return mockJSON(200, { code: 0, data: {} });
    });

    const { createGithubShowStore } = await loadModule();
    const written = await createGithubShowStore().save(local);

    expect(methods).toEqual(['GET']);
    expect(written.rows).toHaveLength(1);
  });
});
