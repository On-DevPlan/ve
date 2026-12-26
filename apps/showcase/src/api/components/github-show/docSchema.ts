// apps/showcase/src/api/components/github-show/docSchema.ts
//
// Zod 校验 GithubShowDoc 的 load / save 边界 + v1.0.0 ~ v1.6.0 → v1.7.0 迁移。
// 防止 KV 里读到脏数据(手改 / 旧版本 / 部分写入)时把 UI 打崩。

import { z } from 'zod';
import type { GithubShowDoc } from './types';
import {
  emptyActivity,
  emptyDoc,
  emptyTombstones,
  migrateDocV100,
  migrateDocV110,
  migrateDocV120,
  migrateDocV130,
  migrateDocV140,
  migrateDocV150,
  migrateDocV160,
} from './types';

const rowSchema = z.object({
  id: z.string().min(1),
  repoUrl: z.string(),
  name: z.string(),
  highlights: z.string(),
  insights: z.string(),
  output: z.string(),
  values: z.record(z.string(), z.string()),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const tombstonesSchema = z.object({
  rows: z.record(z.string(), z.number()),
  columns: z.record(z.string(), z.number()),
});

const widthsSchema = z.record(z.string(), z.number());

const linkSchema = z.object({
  label: z.string(),
  url: z.string(),
});

const activitySchema = z.object({
  login: z.string().optional(),
  totalContributions: z.number().optional(),
  totalCommits: z.number().optional(),
  daily: z.record(z.string(), z.number()).default({}),
  updatedAt: z.number().optional(),
});

const columnV160Schema = z.object({
  id: z.string().min(1),
  title: z.string(),
  type: z.enum(['text', 'multi-select', 'number']),
  createdAt: z.number(),
  // 顺序与 migrateDocV150 的 {...c, updatedAt} 保持一致,保证「迁移 -> 再解析」
  // 的 JSON 完全稳定(多端轮询靠 JSON 比较判断远端是否变化)。
  hiddenInDisplay: z.boolean(),
  updatedAt: z.number().optional(),
});

// ── v1.7.0(当前形态): v1.6 + links + activity(TOML 统计快照)──────────
const docV170Schema = z.object({
  meta: z.object({
    schemaVersion: z.literal('1.7.0'),
    createdAt: z.number(),
    updatedAt: z.number(),
    authorEmail: z.string(),
  }),
  columns: z.array(columnV160Schema),
  rows: z.array(rowSchema),
  widths: widthsSchema.optional().transform((w) => w ?? {}),
  tombstones: tombstonesSchema.optional().transform((t) => t ?? emptyTombstones()),
  links: z.array(linkSchema).optional().transform((l) => l ?? []),
  activity: activitySchema.optional().transform((a) => a ?? emptyActivity()),
});

// ── v1.6.0: widths + tombstones + 列 updatedAt ────────────────────────
const docV160Schema = z.object({
  meta: z.object({
    schemaVersion: z.literal('1.6.0'),
    createdAt: z.number(),
    updatedAt: z.number(),
    authorEmail: z.string(),
  }),
  columns: z.array(columnV160Schema),
  rows: z.array(rowSchema),
  widths: widthsSchema.optional(),
  tombstones: tombstonesSchema.optional(),
});

// ── v1.5.0:两个并行形态(widths 列宽版 / tombstones 同步版)──────────────
const columnV150Schema = columnV160Schema;

const docV150Schema = z.object({
  meta: z.object({
    schemaVersion: z.literal('1.5.0'),
    createdAt: z.number(),
    updatedAt: z.number(),
    authorEmail: z.string(),
  }),
  columns: z.array(columnV150Schema),
  rows: z.array(rowSchema),
  widths: widthsSchema.optional(),
  tombstones: tombstonesSchema.optional(),
});

const docV140Schema = z.object({
  meta: z.object({
    schemaVersion: z.literal('1.4.0'),
    createdAt: z.number(),
    updatedAt: z.number(),
    authorEmail: z.string(),
  }),
  columns: z.array(columnV150Schema.omit({ updatedAt: true })),
  rows: z.array(rowSchema),
});

const columnV130Schema = columnV150Schema.omit({ hiddenInDisplay: true, updatedAt: true });

const docV130Schema = z.object({
  meta: z.object({
    schemaVersion: z.literal('1.3.0'),
    createdAt: z.number(),
    updatedAt: z.number(),
    authorEmail: z.string(),
  }),
  columns: z.array(columnV130Schema),
  rows: z.array(rowSchema),
});

const rowV120Schema = rowSchema.omit({ output: true }).extend({ demoUrl: z.string() });

const docV120Schema = z.object({
  meta: z.object({
    schemaVersion: z.literal('1.2.0'),
    createdAt: z.number(),
    updatedAt: z.number(),
    authorEmail: z.string(),
  }),
  columns: z.array(columnV130Schema),
  rows: z.array(rowV120Schema),
});

const columnV110Schema = z.object({
  id: z.string().min(1),
  title: z.string(),
  type: z.enum(['text', 'link']),
  createdAt: z.number(),
});

const docV110Schema = z.object({
  meta: z.object({
    schemaVersion: z.literal('1.1.0'),
    createdAt: z.number(),
    updatedAt: z.number(),
    authorEmail: z.string(),
  }),
  columns: z.array(columnV110Schema),
  rows: z.array(rowV120Schema),
});

const rowV100Schema = z.object({
  id: z.string().min(1),
  repoUrl: z.string(),
  name: z.string(),
  highlights: z.string(),
  insights: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const docV100Schema = z.object({
  meta: z.object({
    schemaVersion: z.literal('1.0.0'),
    createdAt: z.number(),
    updatedAt: z.number(),
    authorEmail: z.string(),
  }),
  rows: z.array(rowV100Schema),
});

/**
 * 解析 + 迁移一个未知的 KV 值。
 * - 合法 v1.6.0 → 原样返回(补空 widths / tombstones)
 * - 合法 v1.5.0(列宽版或同步版)→ 迁移到 v1.6.0(补齐缺失字段)
 * - 合法 v1.4.0 ~ v1.0.0 → 迁移到 v1.6.0
 * - 其它(脏数据 / 非 JSON)→ 空文档兜底,不抛异常
 */
export function parseDoc(raw: unknown): GithubShowDoc {
  const v17 = docV170Schema.safeParse(raw);
  if (v17.success) return v17.data as GithubShowDoc;

  const v16 = docV160Schema.safeParse(raw);
  if (v16.success) return migrateDocV160(v16.data as Parameters<typeof migrateDocV160>[0]);

  const v15 = docV150Schema.safeParse(raw);
  if (v15.success) return migrateDocV150(v15.data as Parameters<typeof migrateDocV150>[0]);

  const v14 = docV140Schema.safeParse(raw);
  if (v14.success) return migrateDocV140(v14.data);

  const v13 = docV130Schema.safeParse(raw);
  if (v13.success) return migrateDocV130(v13.data);

  const v12 = docV120Schema.safeParse(raw);
  if (v12.success) return migrateDocV120(v12.data);

  const v11 = docV110Schema.safeParse(raw);
  if (v11.success) return migrateDocV110(v11.data);

  const v10 = docV100Schema.safeParse(raw);
  if (v10.success) return migrateDocV100(v10.data);

  return emptyDoc();
}