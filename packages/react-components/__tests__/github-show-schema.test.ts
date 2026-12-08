// __tests__/github-show-schema.test.ts —— docSchema 的版本解析与
// v1.0.0 ~ v1.5.0 → v1.7.0 迁移。
//
// v1.7.0 同时包含:列宽 widths(主线 v1.5)+ 多端同步 tombstones / 列 updatedAt。
// 同期的 v1.5.0 有两种形态(只有 widths / 只有 tombstones),都要能归一化。

import { describe, it, expect } from 'vitest';
import { parseDoc } from '@api/components/github-show/docSchema';
import {
  emptyDoc,
  migrateDocV100,
  migrateDocV110,
  migrateDocV120,
  migrateDocV130,
  migrateDocV140,
  migrateDocV150,
} from '@api/components/github-show/types';

const row = (extra: Record<string, unknown> = {}) => ({
  id: 'r1',
  repoUrl: 'https://github.com/owner/repo',
  name: 'owner/repo',
  highlights: '亮点',
  insights: '启发',
  output: 'https://demo.dev',
  values: {},
  createdAt: 1,
  updatedAt: 1,
  ...extra,
});

function v150WidthsDoc() {
  return {
    meta: { schemaVersion: '1.5.0', createdAt: 1, updatedAt: 2, authorEmail: 'a@b.c' },
    columns: [{ id: 'c1', title: '技术栈', type: 'text', createdAt: 3, hiddenInDisplay: false }],
    rows: [row({ values: { c1: 'TypeScript' } })],
    widths: { __builtin_name: 200, c1: 160 },
  };
}

function v150SyncDoc() {
  return {
    meta: { schemaVersion: '1.5.0', createdAt: 1, updatedAt: 2, authorEmail: 'a@b.c' },
    columns: [{ id: 'c1', title: '技术栈', type: 'text', createdAt: 3, updatedAt: 4, hiddenInDisplay: false }],
    rows: [row({ values: { c1: 'TypeScript' } })],
    tombstones: { rows: { gone: 9 }, columns: {} },
  };
}

function v140Doc() {
  return {
    meta: { schemaVersion: '1.4.0', createdAt: 1, updatedAt: 2, authorEmail: 'a@b.c' },
    columns: [{ id: 'c1', title: '技术栈', type: 'text', createdAt: 3, hiddenInDisplay: false }],
    rows: [row({ values: { c1: 'TypeScript' } })],
  };
}

function v130Doc() {
  return {
    meta: { schemaVersion: '1.3.0', createdAt: 1, updatedAt: 2, authorEmail: 'a@b.c' },
    columns: [{ id: 'c1', title: '技术栈', type: 'text', createdAt: 3 }],
    rows: [row({ values: { c1: 'TypeScript' } })],
  };
}

function v120Doc() {
  return {
    meta: { schemaVersion: '1.2.0', createdAt: 1, updatedAt: 2, authorEmail: 'a@b.c' },
    columns: [{ id: 'c1', title: '技术栈', type: 'text', createdAt: 3 }],
    rows: [
      {
        ...row(),
        output: undefined,
        demoUrl: 'https://demo.dev',
        values: { c1: 'TypeScript' },
      },
    ],
  };
}

function v110Doc() {
  return {
    meta: { schemaVersion: '1.1.0', createdAt: 1, updatedAt: 2, authorEmail: 'a@b.c' },
    columns: [
      { id: 'c1', title: '技术栈', type: 'text', createdAt: 3 },
      { id: 'c2', title: '博客', type: 'link', createdAt: 4 },
    ],
    rows: [
      {
        ...row(),
        output: undefined,
        demoUrl: 'https://demo.dev',
        values: { c1: 'TypeScript', c2: 'https://blog.dev' },
      },
    ],
  };
}

function v100Doc() {
  return {
    meta: { schemaVersion: '1.0.0', createdAt: 1, updatedAt: 2, authorEmail: 'a@b.c' },
    rows: [
      {
        id: 'r1',
        repoUrl: 'https://github.com/owner/repo',
        name: 'owner/repo',
        highlights: '亮点',
        insights: '启发',
        createdAt: 1,
        updatedAt: 1,
      },
    ],
  };
}

describe('parseDoc', () => {
  it('passes through a valid v1.7.0 doc', () => {
    const doc = emptyDoc();
    doc.columns.push({ id: 'c1', title: '评分', type: 'number', createdAt: 1, updatedAt: 1, hiddenInDisplay: false });
    doc.rows.push(row({ values: { c1: '88' } }));
    doc.widths = { __builtin_name: 220 };
    doc.tombstones = { rows: { gone: 9 }, columns: {} };
    doc.links = [{ label: 'GitHub', url: 'https://github.com/octocat' }];
    doc.activity = {
      login: 'octocat',
      totalContributions: 12,
      totalCommits: 34,
      daily: { '2026-12-07': 3 },
      updatedAt: 1,
    };

    const parsed = parseDoc(JSON.parse(JSON.stringify(doc)));
    expect(parsed.meta.schemaVersion).toBe('1.7.0');
    expect(parsed.widths).toEqual({ __builtin_name: 220 });
    expect(parsed.tombstones?.rows.gone).toBe(9);
    expect(parsed.columns[0].updatedAt).toBe(1);
    expect(parsed.links).toEqual([{ label: 'GitHub', url: 'https://github.com/octocat' }]);
    expect(parsed.activity?.daily['2026-12-07']).toBe(3);
    expect(parsed.activity?.totalCommits).toBe(34);
  });

  it('migrates a v1.6.0 doc to v1.7.0 (adds links / activity)', () => {
    const parsed = parseDoc({
      meta: { schemaVersion: '1.6.0', createdAt: 1, updatedAt: 2, authorEmail: 'a@b.c' },
      columns: [{ id: 'c1', title: '技术栈', type: 'text', createdAt: 3, updatedAt: 3, hiddenInDisplay: false }],
      rows: [row()],
      widths: { c1: 200 },
      tombstones: { rows: {}, columns: {} },
    });
    expect(parsed.meta.schemaVersion).toBe('1.7.0');
    expect(parsed.widths).toEqual({ c1: 200 });
    expect(parsed.links).toEqual([]);
    expect(parsed.activity).toEqual({ daily: {} });
  });

  it('migrates a widths-only v1.5.0 doc to v1.7.0', () => {
    const parsed = parseDoc(v150WidthsDoc());
    expect(parsed.meta.schemaVersion).toBe('1.7.0');
    expect(parsed.widths).toEqual({ __builtin_name: 200, c1: 160 });
    expect(parsed.tombstones).toEqual({ rows: {}, columns: {} });
    expect(parsed.columns[0].updatedAt).toBe(3); // 缺省取 createdAt
  });

  it('migrates a tombstones-only v1.5.0 doc to v1.7.0', () => {
    const parsed = parseDoc(v150SyncDoc());
    expect(parsed.meta.schemaVersion).toBe('1.7.0');
    expect(parsed.widths).toEqual({});
    expect(parsed.tombstones?.rows.gone).toBe(9);
    expect(parsed.columns[0].updatedAt).toBe(4);
  });

  it('migration is idempotent (two parses produce the same JSON)', () => {
    const once = parseDoc(v150WidthsDoc());
    const twice = parseDoc(JSON.parse(JSON.stringify(once)));
    expect(JSON.stringify(twice)).toBe(JSON.stringify(once));
  });

  it('migrates v1.4.0 (columns gain updatedAt, widths + tombstones added)', () => {
    const parsed = parseDoc(v140Doc());
    expect(parsed.meta.schemaVersion).toBe('1.7.0');
    expect(parsed.columns[0]).toEqual({
      id: 'c1',
      title: '技术栈',
      type: 'text',
      createdAt: 3,
      updatedAt: 3,
      hiddenInDisplay: false,
    });
    expect(parsed.widths).toEqual({});
    expect(parsed.tombstones).toEqual({ rows: {}, columns: {} });
  });

  it('migrates v1.3.0 (columns gain hiddenInDisplay / updatedAt)', () => {
    const parsed = parseDoc(v130Doc());
    expect(parsed.meta.schemaVersion).toBe('1.7.0');
    expect(parsed.columns[0].hiddenInDisplay).toBe(false);
    expect(parsed.columns[0].updatedAt).toBe(3);
  });

  it('migrates v1.2.0 (demoUrl -> output)', () => {
    const parsed = parseDoc(v120Doc());
    expect(parsed.meta.schemaVersion).toBe('1.7.0');
    expect(parsed.rows[0].output).toBe('https://demo.dev');
    expect((parsed.rows[0] as unknown as Record<string, unknown>).demoUrl).toBeUndefined();
  });

  it('migrates v1.1.0 (link columns become text)', () => {
    const parsed = parseDoc(v110Doc());
    expect(parsed.meta.schemaVersion).toBe('1.7.0');
    expect(parsed.columns.map((c) => c.type)).toEqual(['text', 'text']);
    expect(parsed.rows[0].values.c2).toBe('https://blog.dev');
  });

  it('migrates v1.0.0 (adds output / values / columns)', () => {
    const parsed = parseDoc(v100Doc());
    expect(parsed.meta.schemaVersion).toBe('1.7.0');
    expect(parsed.columns).toEqual([]);
    expect(parsed.rows[0].output).toBe('');
    expect(parsed.rows[0].values).toEqual({});
    expect(parsed.widths).toEqual({});
  });

  it('falls back to empty doc on garbage', () => {
    expect(parseDoc(null).rows).toEqual([]);
    expect(parseDoc('nope').rows).toEqual([]);
    expect(parseDoc({ meta: {}, rows: [] }).rows).toEqual([]);
  });
});

describe('migrate helpers', () => {
  it('migrateDocV150 keeps tombstones / widths and normalizes updatedAt', () => {
    const migrated = migrateDocV150(v150SyncDoc() as Parameters<typeof migrateDocV150>[0]);
    expect(migrated.meta.schemaVersion).toBe('1.7.0');
    expect(migrated.tombstones?.rows.gone).toBe(9);
    expect(migrated.widths).toEqual({});
  });

  it('migrateDocV100 / V110 / V120 / V130 / V140 all target 1.7.0', () => {
    expect(migrateDocV100(v100Doc() as Parameters<typeof migrateDocV100>[0]).meta.schemaVersion).toBe('1.7.0');
    expect(migrateDocV110(v110Doc() as Parameters<typeof migrateDocV110>[0]).meta.schemaVersion).toBe('1.7.0');
    expect(migrateDocV120(v120Doc() as Parameters<typeof migrateDocV120>[0]).meta.schemaVersion).toBe('1.7.0');
    expect(migrateDocV130(v130Doc() as Parameters<typeof migrateDocV130>[0]).meta.schemaVersion).toBe('1.7.0');
    expect(migrateDocV140(v140Doc() as Parameters<typeof migrateDocV140>[0]).meta.schemaVersion).toBe('1.7.0');
  });
});