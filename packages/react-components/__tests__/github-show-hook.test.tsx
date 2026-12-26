// @vitest-environment jsdom
// __tests__/github-show-hook.test.tsx —— 数据层 hook 的并发安全回归。
//
// 重点:删除自定义列只应清掉该列的值,不能把所有行的 updatedAt 抬高 ——
// 否则多端合并时会用"删列后的整行"覆盖另一台设备对无关字段的并发编辑。

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { useGithubShow } from '../src/github-show/src/hooks/useGithubShow';

type Api = ReturnType<typeof useGithubShow>;

let api: Api | null = null;

function Harness() {
  api = useGithubShow();
  return null;
}

describe('useGithubShow', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(<Harness />);
      await Promise.resolve();
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    localStorage.clear();
  });

  it('deleteColumn clears values without bumping unrelated row updatedAt', async () => {
    let colId = '';
    let rowId = '';

    await act(async () => {
      colId = api!.addColumn('标签', 'text')!;
      const created = api!.addRow({ name: 'owner/repo' })!;
      rowId = created.id;
      api!.updateRow(rowId, { values: { [colId]: '自研' } });
    });

    const before = api!.doc.rows.find((r) => r.id === rowId)!.updatedAt;
    expect(before).toBeGreaterThan(0);

    // 让时间至少前进 1ms,确保"被 bump"能被断言捕获
    await new Promise((resolve) => setTimeout(resolve, 5));

    await act(async () => {
      api!.deleteColumn(colId);
    });

    const row = api!.doc.rows.find((r) => r.id === rowId)!;
    expect(row.values).toEqual({});
    expect(row.updatedAt).toBe(before);
  });

  it('deleteRow records a tombstone so the row cannot be merged back', async () => {
    let rowId = '';
    await act(async () => {
      rowId = api!.addRow({ name: 'gone' })!.id;
      api!.deleteRow(rowId);
    });

    expect(api!.doc.rows).toHaveLength(0);
    expect(api!.doc.tombstones.rows[rowId]).toBeGreaterThan(0);
  });
});
