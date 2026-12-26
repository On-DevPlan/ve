// kvHelpers.ts — KV 缺失与组角色探测（封面/皮肤/表情共用）
//
// key not found（ApiError code 50）是「尚未初始化」的正常态，不是故障。
// 同组任意可读 key 可带回 myRole；组内全空时若已登录，暂按 admin 允许首次 set。

import { ApiError, kvV1Service } from '@api/services';
import { jwtAuth } from '@api/http/auth-store';

export type GroupRole = 'owner' | 'admin' | 'writer' | 'reader';

/** 探 role 时优先尝试的同组 key（存在则带回 myRole）。 */
export const K_GROUP_ROLE_PROBE_KEYS = [
  'game-center_catalog:index',
  'chess_skin:index',
  'gomoku_skin:index',
  'emoji_common:index',
  'novel_reader_catalog:index',
] as const;

export function isKvKeyMissing(e: unknown): boolean {
  if (e instanceof ApiError) return e.code === 50 || e.code === 404;
  const msg = e instanceof Error ? e.message : String(e);
  return /not found|不存在|无此 key/i.test(msg);
}

/**
 * 解析 group 内当前用户角色。
 * - 未登录 → null
 * - 任一 probe key 可读 → 用其 myRole
 * - 全缺失但已登录 → 'admin'（允许首次写入建 key；后端 set 仍会鉴权）
 */
export async function resolveGroupRole(
  groupId: number,
  probeKeys: readonly string[] = K_GROUP_ROLE_PROBE_KEYS,
): Promise<GroupRole | null> {
  if (!jwtAuth.state.token) return null;
  for (const key of probeKeys) {
    try {
      const item = await kvV1Service.get({ key, groupId });
      const role = item.myRole as GroupRole | undefined;
      if (role) return role;
    } catch (e) {
      if (!isKvKeyMissing(e)) {
        // 权限/网络错误：继续试下一个；全失败再 fallback
        continue;
      }
    }
  }
  return 'admin';
}

export interface KvIndexRead {
  /** KV value 原文（未解析）。 */
  value: string;
  /** RBAC 读到的组内角色；走匿名公开读时恒为 null（无身份）。 */
  myRole: GroupRole | null;
  /** true = 本次是匿名公开读兜底拿到的。 */
  viaPublic: boolean;
}

/**
 * 读 KV 索引行（emoji_<scope>:index 等）：已登录优先走 RBAC 读（带 myRole，
 * 决定 canEdit）；未登录或 RBAC 读失败（401/403/网络）时落到匿名公开读
 * `/kv/public/:key?groupId=` 兜底。
 *
 * 背景（#158）：索引按契约写 `visibility='public'`（fr 客户端匿名读），
 * 但管理后台此前只走 RBAC 读——未登录 / 无组内读权限时 401，面板显示
 * 「还没有表情 / 共 0 个表情」，被误判成「表情包未接入」。公开读兜底后
 * 只读可见已接入的表情，写操作仍由 canEdit（myRole）把门。
 *
 * 失败一律抛出（key 不存在时抛 ApiError code 50/404，调用方用
 * [isKvKeyMissing] 区分「尚未初始化」与真故障）。
 */
export async function readKvIndex(key: string, groupId: number): Promise<KvIndexRead> {
  if (jwtAuth.state.token) {
    try {
      const item = await kvV1Service.get({ key, groupId });
      return {
        value: item.value,
        myRole: (item.myRole as GroupRole | undefined) ?? null,
        viaPublic: false,
      };
    } catch {
      // 401/403/网络：落到公开读兜底，不在这里判定 key 是否缺失。
    }
  }
  const pub = await kvV1Service.getPublic({ key, groupId });
  return { value: pub.value, myRole: null, viaPublic: true };
}

/** 安全解析 JSON array；失败返回 []。 */
export function parseJsonArray(raw: string): unknown[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
