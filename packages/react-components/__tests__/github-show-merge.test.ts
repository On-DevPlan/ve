// __tests__/github-show-merge.test.ts —— 多端合并引擎(mergeDocs)单测。
//
// 覆盖:行/列并集、行级 LWW、删除墓碑防复活、顺序基准、按列清理孤儿值、
// 墓碑 TTL 裁剪、不修改入参、统计与 changed 标记。

import { describe, it, expect } from 'vitest';
import { mergeDocs, TOMBSTONE_TTL_MS, hasContent, totalMergedEntries } from '@api/components/github-show/merge';
import type { GithubShowColumn, GithubShowDoc, GithubShowRow } from '@api/components/github-show/types';
import { emptyDoc, emptyTombstones } from '@api/components/github-show/types';

const NOW = 10_000_000_000;

function row(id: string, overrides: Partial<GithubShowRow> = {}): GithubShowRow {
  return {
    id,
    repoUrl: `https://github.com/o/${id}`,
    name: id,
    highlights: '',
    insights: '',
    output: '',
    values: {},
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function col(id: string, overrides: Partial<GithubShowColumn> = {}): GithubShowColumn {
  return {
    id,
    title: id,
    type: 'text',
    createdAt: 1,
    updatedAt: 1,
    hiddenInDisplay: false,
    ...overrides,
  };
}

function doc(
  rows: GithubShowRow[] = [],
  columns: GithubShowColumn[] = [],
  meta: Partial<GithubShowDoc['meta']> = {},
  tombstones = emptyTombstones(),
): GithubShowDoc {
  return {
    meta: {
      schemaVersion: '1.7.0',
      createdAt: 1,
      updatedAt: 1,
      authorEmail: 'a@b.c',
      ...meta,
    },
    columns,
    rows,
    widths: {},
    tombstones,
    links: [],
  };
}

describe('mergeDocs', () => {
  it('unions rows and columns from both sides', () => {
    const local = doc([row('a')], [col('c1')]);
    const remote = doc([row('b')], [col('c2')]);
    const { doc: merged, stats, changed } = mergeDocs(local, remote, { now: NOW });

    expect(merged.rows.map((r) => r.id).sort()).toEqual(['a', 'b']);
    expect(merged.columns.map((c) => c.id).sort()).toEqual(['c1', 'c2']);
    expect(stats.rowsAdded).toBe(1);
    expect(stats.columnsAdded).toBe(1);
    expect(changed).toBe(true);
  });

  it('keeps the newer copy of a row (row-level LWW)', () => {
    const local = doc([row('a', { name: '本地新', updatedAt: 20 })]);
    const remote = doc([row('a', { name: '远端旧', updatedAt: 10 })]);
    const { doc: merged, stats } = mergeDocs(local, remote, { now: NOW });

    expect(merged.rows[0].name).toBe('本地新');
    expect(stats.rowsUpdated).toBe(0); // 相对 local 没变化
  });

  it('takes remote edits made after the local version', () => {
    const local = doc([row('a', { name: '旧', updatedAt: 10 })]);
    const remote = doc([row('a', { name: '新', updatedAt: 20 })]);
    const { doc: merged, stats } = mergeDocs(local, remote, { now: NOW });

    expect(merged.rows[0].name).toBe('新');
    expect(stats.rowsUpdated).toBe(1);
  });

  it('prefers local on identical updatedAt (no visual jump while editing)', () => {
    const local = doc([row('a', { name: 'local', updatedAt: 10 })]);
    const remote = doc([row('a', { name: 'remote', updatedAt: 10 })]);
    expect(mergeDocs(local, remote, { now: NOW }).doc.rows[0].name).toBe('local');
  });

  it('does not resurrect a row deleted elsewhere (tombstone wins)', () => {
    const local = doc(
      [],
      [],
      {},
      { rows: { a: NOW - 100 }, columns: {} },
    );
    const remote = doc([row('a', { updatedAt: NOW - 200 })]);
    const { doc: merged, stats } = mergeDocs(local, remote, { now: NOW });

    expect(merged.rows).toHaveLength(0);
    expect(stats.rowsDeleted).toBe(0); // local 本来就没有 a(已删)
    expect(merged.tombstones.rows.a).toBe(NOW - 100);
  });

  it('keeps a row edited after the tombstone timestamp', () => {
    const local = doc([], [], {}, { rows: { a: NOW - 200 }, columns: {} });
    const remote = doc([row('a', { updatedAt: NOW - 100 })]);
    const { doc: merged } = mergeDocs(local, remote, { now: NOW });

    expect(merged.rows.map((r) => r.id)).toEqual(['a']);
    expect(merged.tombstones.rows.a).toBe(NOW - 200);
  });

  it('removes values of deleted columns from surviving rows', () => {
    const local = doc(
      [row('a', { values: { c1: 'x' }, updatedAt: NOW - 200 })],
      [],
      {},
      { rows: {}, columns: { c1: NOW - 100 } },
    );
    const remote = doc(
      [row('a', { values: { c1: 'x', c2: 'y' }, updatedAt: NOW - 100 })],
      [col('c2')],
    );
    const { doc: merged } = mergeDocs(local, remote, { now: NOW });

    expect(merged.columns.map((c) => c.id)).toEqual(['c2']);
    expect(merged.rows[0].values).toEqual({ c2: 'y' });
  });

  it('keeps values of a column whose edit is newer than its tombstone', () => {
    // 设备 A 删列 c1(墓碑 NOW-200),设备 B 之后重命名了 c1(updatedAt NOW-100)
    const local = doc(
      [row('a', { values: { c1: 'x' }, updatedAt: NOW - 300 })],
      [],
      {},
      { rows: {}, columns: { c1: NOW - 200 } },
    );
    const remote = doc(
      [row('a', { values: { c1: 'y' }, updatedAt: NOW - 100 })],
      [col('c1', { createdAt: NOW - 400, updatedAt: NOW - 100, title: '新名字' })],
    );
    const { doc: merged } = mergeDocs(local, remote, { now: NOW });

    expect(merged.columns.map((c) => c.id)).toEqual(['c1']);
    expect(merged.columns[0].title).toBe('新名字');
    expect(merged.rows[0].values).toEqual({ c1: 'y' });
  });

  it('uses the newer document as the row-order base', () => {
    const local = doc([row('a'), row('b')], [], { updatedAt: 10 });
    const remote = doc([row('b'), row('a')], [], { updatedAt: 20 });
    const { doc: merged } = mergeDocs(local, remote, { now: NOW });

    expect(merged.rows.map((r) => r.id)).toEqual(['b', 'a']);
  });

  it('appends rows unique to the older document after the base order', () => {
    const local = doc([row('local-only'), row('shared')], [], { updatedAt: 20 });
    const remote = doc([row('shared'), row('remote-only')], [], { updatedAt: 10 });
    const { doc: merged } = mergeDocs(local, remote, { now: NOW });

    expect(merged.rows.map((r) => r.id)).toEqual(['local-only', 'shared', 'remote-only']);
  });

  it('prunes tombstones older than the TTL', () => {
    const ancient = NOW - TOMBSTONE_TTL_MS - 1;
    const local = doc([], [], {}, { rows: { old: ancient }, columns: {} });
    const remote = doc([], [], {}, { rows: { fresh: NOW - 1000 }, columns: {} });
    const { doc: merged } = mergeDocs(local, remote, { now: NOW });

    expect(merged.tombstones.rows.old).toBeUndefined();
    expect(merged.tombstones.rows.fresh).toBe(NOW - 1000);
  });

  it('does not mutate either input document', () => {
    const local = doc([row('a', { name: 'local', updatedAt: 20 })], [col('c1')]);
    const remote = doc([row('a', { name: 'remote', updatedAt: 10 }), row('b')]);
    const beforeLocal = JSON.stringify(local);
    const beforeRemote = JSON.stringify(remote);

    mergeDocs(local, remote, { now: NOW });

    expect(JSON.stringify(local)).toBe(beforeLocal);
    expect(JSON.stringify(remote)).toBe(beforeRemote);
  });

  it('reports changed=false for identical docs', () => {
    const a = doc([row('a', { updatedAt: 5 })], [col('c1', { updatedAt: 5 })]);
    const b = JSON.parse(JSON.stringify(a)) as GithubShowDoc;
    const { changed, stats } = mergeDocs(a, b, { now: NOW });

    expect(changed).toBe(false);
    expect(totalMergedEntries(stats)).toBe(0);
  });

  it('is deterministic: same inputs produce the same output even if now changes', () => {
    const local = doc([row('a', { updatedAt: 10 })], [col('c1')]);
    const remote = doc([row('b', { updatedAt: 20 })], [col('c2')]);
    const one = JSON.stringify(mergeDocs(local, remote, { now: NOW }).doc);
    const two = JSON.stringify(mergeDocs(local, remote, { now: NOW + 5000 }).doc);
    expect(two).toBe(one);
  });

  it('unions header links by url and takes the newer activity snapshot', () => {
    const local = doc([], [], { updatedAt: 10 });
    local.links = [{ label: 'GitHub-old', url: 'https://github.com/me' }];
    local.activity = { daily: { '2026-01-01': 1 }, updatedAt: 10 };

    const remote = doc([], [], { updatedAt: 20 });
    remote.links = [
      { label: 'GitHub', url: 'https://github.com/me' },
      { label: 'Blog', url: 'https://me.dev' },
    ];
    remote.activity = {
      daily: { '2026-01-01': 2, '2026-01-02': 3 },
      totalCommits: 99,
      updatedAt: 20,
    };

    const { doc: merged } = mergeDocs(local, remote, { now: NOW });
    expect(merged.links).toEqual([
      { label: 'GitHub', url: 'https://github.com/me' },
      { label: 'Blog', url: 'https://me.dev' },
    ]);
    expect(merged.activity?.daily).toEqual({ '2026-01-01': 2, '2026-01-02': 3 });
    expect(merged.activity?.totalCommits).toBe(99);
  });

  it('keeps activity when only one side has imported it', () => {
    const local = doc([], [], { updatedAt: 10 });
    local.activity = { daily: { '2026-01-01': 4 }, updatedAt: 10 };
    const remote = doc([], [], { updatedAt: 20 });
    const { doc: merged } = mergeDocs(local, remote, { now: NOW });
    expect(merged.activity?.daily['2026-01-01']).toBe(4);
  });

  it('merges meta timestamps (min createdAt / max updatedAt / authorEmail fallback)', () => {
    const local = doc([], [], { createdAt: 100, updatedAt: 200, authorEmail: '' });
    const remote = doc([], [], { createdAt: 50, updatedAt: 300, authorEmail: 'r@b.c' });
    const { doc: merged } = mergeDocs(local, remote, { now: NOW });

    expect(merged.meta.createdAt).toBe(50);
    expect(merged.meta.updatedAt).toBe(300);
    expect(merged.meta.authorEmail).toBe('r@b.c');
  });
});

describe('helpers', () => {
  it('hasContent ignores empty docs', () => {
    expect(hasContent(emptyDoc())).toBe(false);
    expect(hasContent(doc([row('a')]))).toBe(true);
    expect(hasContent(doc([], [col('c1')]))).toBe(true);
  });

  it('hasContent counts links / activity-only docs (guest imported just the heatmap)', () => {
    const withLink = doc([], []);
    withLink.links = [{ label: 'GitHub', url: 'https://github.com/me' }];
    expect(hasContent(withLink)).toBe(true);

    const withActivity = doc([], []);
    withActivity.activity = { daily: { '2026-12-07': 1 } };
    expect(hasContent(withActivity)).toBe(true);
  });

  it('hasContent counts tombstones (guest deleted everything before login)', () => {
    const tombstoneOnly = doc([], [], {}, { rows: { gone: NOW - 100 }, columns: {} });
    expect(hasContent(tombstoneOnly)).toBe(true);
  });

  it('tombstone-only local doc removes the remote copy during guest takeover merge', () => {
    // 游客把行删光(只有墓碑),云端还留着这一行
    const guest = doc([], [], { updatedAt: NOW - 100 }, { rows: { gone: NOW - 50 }, columns: {} });
    const cloud = doc([row('gone', { updatedAt: NOW - 200 })], [], { updatedAt: NOW - 200 });
    const { doc: merged } = mergeDocs(guest, cloud, { now: NOW });

    expect(merged.rows).toHaveLength(0);
    expect(merged.tombstones.rows.gone).toBe(NOW - 50);
  });
});
