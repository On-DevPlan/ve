// src/engine/merge.ts —— 多端文档合并(纯函数,无 UI / 无 IO,可单测)。
//
// 背景:github-show 整份文档存一个 KV blob,没有服务端版本号。
// 两台设备各自加载 → 各自编辑 → 各自覆盖写,后写者会静默吞掉先写者的修改。
// 这里的合并策略在客户端补齐这一层:
//
//   1) 行 / 列按 id 求并集;
//   2) 同一 id 两边都有 → 取 updatedAt 较新的一份(行级 / 列级 LWW);
//   3) 删除用墓碑(tombstones)表达:墓碑时间 >= 对端该行/列的 updatedAt,
//      说明对端拿到的是删除前的旧数据,不再并回;
//   4) 顺序以 meta.updatedAt 较新的那份文档为基准,另一份里独有的行追加在后;
//   5) 墓碑保留 30 天(TOMBSTONE_TTL_MS),过期后裁剪,避免 blob 无限增长。
//
// 已知边界:
//   - 同一行在两台设备上「同时改不同字段」时,以较新的整行为准,不做字段级
//     三路合并 —— 没有 base 版本可依,做字段级合并只能靠猜。
//   - updatedAt 来自各自设备的客户端时钟;时钟明显漂移时,LWW 可能选错。
//     这是无服务端版本号方案下的固有代价(若要更强一致性,需要后端提供
//     revision / CAS,当前 KV 接口没有)。
//   - 保存是「读-合并-写」而非原子 CAS;两台设备在同一瞬间保存仍可能有一方
//     的写入被覆盖。轮询会让下一次同步重新合并,通常能收敛。

// 目录内 import 走相对路径:api/components/* → 组件包会反向 import 本目录,
// 用 @api 别名会形成 self-cycle(见 web-work-flow B03 / B04)。
import type { GithubShowColumn, GithubShowDoc, GithubShowRow, GithubShowTombstones } from './types';
import { BUILTIN_COLUMN_IDS, emptyTombstones } from './types';

/** 墓碑保留时长:30 天。超过这个时间仍离线的设备,合并时可能让删除"复活"。 */
export const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface MergeStats {
  rowsAdded: number;
  rowsUpdated: number;
  rowsDeleted: number;
  columnsAdded: number;
  columnsUpdated: number;
  columnsDeleted: number;
}

export interface MergeResult {
  doc: GithubShowDoc;
  /** 相对第一个参数(local)的变化统计,供 UI 提示「已合并 N 项」 */
  stats: MergeStats;
  /** 合并结果是否与 local 不同(不同 = 需要写回 / 刷新界面) */
  changed: boolean;
}

interface MergeOptions {
  /** 墓碑裁剪基准时间,默认 Date.now();测试可注入固定值 */
  now?: number;
}

function tombstonesOf(doc: GithubShowDoc): GithubShowTombstones {
  return doc.tombstones ?? emptyTombstones();
}

/** 合并两份墓碑,同名取更晚的删除时间,并裁剪超过 TTL 的条目。 */
function mergeTombstones(
  a: GithubShowTombstones,
  b: GithubShowTombstones,
  now: number,
): GithubShowTombstones {
  const mergeGroup = (x: Record<string, number>, y: Record<string, number>) => {
    const out: Record<string, number> = {};
    for (const key of new Set([...Object.keys(x ?? {}), ...Object.keys(y ?? {})])) {
      const at = Math.max(x?.[key] ?? 0, y?.[key] ?? 0);
      if (at > 0 && now - at <= TOMBSTONE_TTL_MS) out[key] = at;
    }
    return out;
  };
  return {
    rows: mergeGroup(a.rows, b.rows),
    columns: mergeGroup(a.columns, b.columns),
  };
}

/** 是否被墓碑标记为已删除:删除时间不早于该条目的最后修改时间。 */
function isTombstoned(tombstoneAt: number | undefined, updatedAt: number): boolean {
  return typeof tombstoneAt === 'number' && tombstoneAt >= updatedAt;
}

function newerBy<T extends { updatedAt: number }>(local: T, remote: T): T {
  // 同毫秒冲突时保留 local —— 本机正在编辑,优先不让用户看到内容回跳
  return remote.updatedAt > local.updatedAt ? remote : local;
}

function sameRow(a: GithubShowRow, b: GithubShowRow): boolean {
  return (
    a.updatedAt === b.updatedAt &&
    a.repoUrl === b.repoUrl &&
    a.name === b.name &&
    a.highlights === b.highlights &&
    a.insights === b.insights &&
    a.output === b.output &&
    JSON.stringify(a.values) === JSON.stringify(b.values)
  );
}

function sameColumn(a: GithubShowColumn, b: GithubShowColumn): boolean {
  return (
    a.updatedAt === b.updatedAt &&
    a.title === b.title &&
    a.type === b.type &&
    a.hiddenInDisplay === b.hiddenInDisplay
  );
}

/**
 * 合并两份文档。不修改入参,返回新对象。
 *
 * @param local  本机当前文档(通常包含尚未同步的编辑)
 * @param remote 另一份文档(云端 / 另一个标签页 / 另一台设备)
 */
export function mergeDocs(
  local: GithubShowDoc,
  remote: GithubShowDoc,
  options: MergeOptions = {},
): MergeResult {
  const now = options.now ?? Date.now();
  const tombstones = mergeTombstones(tombstonesOf(local), tombstonesOf(remote), now);

  // 顺序基准:meta.updatedAt 较新的一方;同值优先 local
  const baseFirst = remote.meta.updatedAt > local.meta.updatedAt;
  const first = baseFirst ? remote : local;
  const second = baseFirst ? local : remote;

  // ── 行 ────────────────────────────────────────────────
  const localById = new Map(local.rows.map((r) => [r.id, r]));
  const remoteById = new Map(remote.rows.map((r) => [r.id, r]));

  const mergedRows: GithubShowRow[] = [];
  const seenRows = new Set<string>();
  const pickRow = (id: string): GithubShowRow | null => {
    const l = localById.get(id);
    const r = remoteById.get(id);
    const picked = l && r ? newerBy(l, r) : (l ?? r)!;
    if (isTombstoned(tombstones.rows[id], picked.updatedAt)) return null;
    return picked;
  };

  // 先按基准顺序,再追加另一方独有行(保持其在源文档中的相对顺序)
  for (const row of first.rows) {
    if (seenRows.has(row.id)) continue;
    const picked = pickRow(row.id);
    seenRows.add(row.id);
    if (picked) mergedRows.push(picked);
  }
  for (const row of second.rows) {
    if (seenRows.has(row.id)) continue;
    const picked = pickRow(row.id);
    seenRows.add(row.id);
    if (picked) mergedRows.push(picked);
  }

  // ── 列 ────────────────────────────────────────────────
  const localCols = new Map(local.columns.map((c) => [c.id, c]));
  const remoteCols = new Map(remote.columns.map((c) => [c.id, c]));
  const mergedColumns: GithubShowColumn[] = [];
  const seenCols = new Set<string>();
  const pickColumn = (id: string): GithubShowColumn | null => {
    const l = localCols.get(id);
    const r = remoteCols.get(id);
    const picked = l && r ? newerBy(l, r) : (l ?? r)!;
    if (isTombstoned(tombstones.columns[id], picked.updatedAt)) return null;
    return picked;
  };
  for (const col of first.columns) {
    if (seenCols.has(col.id)) continue;
    const picked = pickColumn(col.id);
    seenCols.add(col.id);
    if (picked) mergedColumns.push(picked);
  }
  for (const col of second.columns) {
    if (seenCols.has(col.id)) continue;
    const picked = pickColumn(col.id);
    seenCols.add(col.id);
    if (picked) mergedColumns.push(picked);
  }

  // 被删列的单元格值一并清掉(对端旧 doc 可能仍带这些值)。
  // 只清「有墓碑的列」,不要按 mergedColumns 清所有未知 id —— 旧文档 / 导入的
  // 值可能暂时没有对应列定义,直接清会让用户数据凭空消失。
  // 只有「有墓碑且最终不在 mergedColumns 里」的列才算被删。若对端在删除后又
  // 重命名/切换了该列(updatedAt 晚于墓碑),pickColumn 会保留它 —— 这时不能
  // 把它的单元格值清掉。
  const liveColumnIds = new Set(mergedColumns.map((c) => c.id));
  const deletedColumnIds = new Set(
    Object.keys(tombstones.columns).filter((id) => !liveColumnIds.has(id)),
  );
  const cleanedRows = mergedRows.map((row) => {
    const keys = Object.keys(row.values);
    if (!keys.some((k) => deletedColumnIds.has(k))) return row;
    const values: Record<string, string> = {};
    for (const k of keys) if (!deletedColumnIds.has(k)) values[k] = row.values[k];
    return { ...row, values };
  });

  // ── 列宽(纯展示属性,新文档优先)──────────────────────
  const liveWidthIds = new Set<string>([
    ...Object.values(BUILTIN_COLUMN_IDS),
    ...mergedColumns.map((c) => c.id),
  ]);
  const mergedWidths: Record<string, number> = {};
  for (const [id, px] of Object.entries({ ...(second.widths ?? {}), ...(first.widths ?? {}) })) {
    if (liveWidthIds.has(id)) mergedWidths[id] = px;
  }

  // ── 外链(按 url 去重,新文档优先)────────────────────
  const mergedLinks: Array<{ label: string; url: string }> = [];
  const seenUrls = new Set<string>();
  for (const link of [...(first.links ?? []), ...(second.links ?? [])]) {
    const url = (link.url ?? '').trim();
    if (!url || seenUrls.has(url)) continue;
    seenUrls.add(url);
    mergedLinks.push({ label: link.label || url, url });
  }

  // ── 贡献快照(整份取较新;两边都有数据时按 updatedAt,平手取天数多的)──
  const pickActivity = (a: GithubShowDoc['activity'], b: GithubShowDoc['activity']) => {
    const aDays = Object.keys(a?.daily ?? {}).length;
    const bDays = Object.keys(b?.daily ?? {}).length;
    if (aDays === 0) return b;
    if (bDays === 0) return a;
    const ta = a?.updatedAt ?? 0;
    const tb = b?.updatedAt ?? 0;
    if (ta !== tb) return tb > ta ? b : a;
    return bDays > aDays ? b : a;
  };
  const mergedActivity = pickActivity(local.activity, remote.activity);

  // ── meta ──────────────────────────────────────────────
  const merged: GithubShowDoc = {
    meta: {
      schemaVersion: '1.7.0',
      // 不要掺 now:合并结果必须稳定(同样的两份输入 -> 同样的输出),
      // 否则「合并 → 保存 → 再合并」可能因 createdAt 每次变化而无限重写。
      createdAt: (() => {
        const candidates = [local.meta.createdAt, remote.meta.createdAt].filter((n) => n > 0);
        return candidates.length > 0 ? Math.min(...candidates) : 0;
      })(),
      updatedAt: Math.max(local.meta.updatedAt, remote.meta.updatedAt),
      authorEmail: local.meta.authorEmail || remote.meta.authorEmail,
    },
    columns: mergedColumns,
    rows: cleanedRows,
    widths: mergedWidths,
    tombstones,
    links: mergedLinks,
    activity: mergedActivity,
  };

  const stats = diffStats(local, merged);
  const changed = JSON.stringify(local) !== JSON.stringify(merged);

  return { doc: merged, stats, changed };
}

/** 计算结果相对 local 的变化(用于 UI 提示与测试断言)。 */
function diffStats(local: GithubShowDoc, merged: GithubShowDoc): MergeStats {
  const localRows = new Map(local.rows.map((r) => [r.id, r]));
  const mergedRows = new Map(merged.rows.map((r) => [r.id, r]));
  let rowsAdded = 0;
  let rowsUpdated = 0;
  let rowsDeleted = 0;
  for (const [id, row] of mergedRows) {
    const before = localRows.get(id);
    if (!before) rowsAdded += 1;
    else if (!sameRow(before, row)) rowsUpdated += 1;
  }
  for (const id of localRows.keys()) if (!mergedRows.has(id)) rowsDeleted += 1;

  const localCols = new Map(local.columns.map((c) => [c.id, c]));
  const mergedCols = new Map(merged.columns.map((c) => [c.id, c]));
  let columnsAdded = 0;
  let columnsUpdated = 0;
  let columnsDeleted = 0;
  for (const [id, col] of mergedCols) {
    const before = localCols.get(id);
    if (!before) columnsAdded += 1;
    else if (!sameColumn(before, col)) columnsUpdated += 1;
  }
  for (const id of localCols.keys()) if (!mergedCols.has(id)) columnsDeleted += 1;

  return { rowsAdded, rowsUpdated, rowsDeleted, columnsAdded, columnsUpdated, columnsDeleted };
}

/**
 * 文档是否有需要参与同步的内容(空文档不需要参与游客数据接管)。
 * 墓碑也算:游客把行全删光后,本地是一份「只有墓碑、没有行」的文档 ——
 * 登录时必须把它并进云端,否则云端旧行会复活。
 */
export function hasContent(doc: GithubShowDoc): boolean {
  if (doc.rows.length > 0 || doc.columns.length > 0) return true;
  const tombstones = tombstonesOf(doc);
  if (Object.keys(tombstones.rows).length > 0 || Object.keys(tombstones.columns).length > 0) return true;
  // 只导入了热力图 / 主页链接(没有项目行)也算有内容 —— 否则游客登录时会丢。
  if ((doc.links ?? []).length > 0) return true;
  return Object.keys(doc.activity?.daily ?? {}).length > 0;
}

/** 合并统计是否值得提示用户(只算新增 / 修改 / 删除的条目数)。 */
export function totalMergedEntries(stats: MergeStats): number {
  return (
    stats.rowsAdded +
    stats.rowsUpdated +
    stats.rowsDeleted +
    stats.columnsAdded +
    stats.columnsUpdated +
    stats.columnsDeleted
  );
}
