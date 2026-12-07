// apps/showcase/src/api/components/github-show/createGithubShowStore.ts
//
// 业务封装:把整个 GithubShowDoc(JSON blob)整体读写进 kvV1。
// 复用 shortcut-library / color-studio 的单 key + 单 tag + 不传 groupId 范式
// (模型二 single-blob):后端走 caller 的 default_group_id,不传 groupId。
//
// 组件不直接接触 kvV1Service —— 业务封装负责拼成组件语义的 API。
//
// 多端同步(2026-12):
//   - load():区分「KV 不存在」(code 50 / 404 → 空文档)与「读取失败」(网络 / 5xx
//     → 抛错)。以前一律吞成空文档,会让 UI 显示空库,随后 debounce 保存把云端
//     数据覆盖掉 —— 这是真实的数据丢失路径。
//   - save():先读云端、与本地做 mergeDocs,再写回合并结果,最后把合并结果返回给
//     调用方。两台设备同时编辑时,不会整份互相覆盖;删除靠墓碑防复活。
//   - 写入失败会抛错,由 hook 显示「同步失败」并提供重试。

import { kvV1Service } from '../../services';
import { ApiError } from '../../services/base';
import { parseDoc } from './docSchema';
import { mergeDocs } from './merge';
import type { GithubShowDoc } from './types';
import { emptyDoc } from './types';

export const GITHUB_SHOW_KV_KEY = 'github-show';
const GITHUB_SHOW_TAGS = ['github-show'] as const;

export interface GithubShowStoreLite {
  /** 读取云端文档;仅「不存在」返回空文档,其它错误抛出。 */
  load(): Promise<GithubShowDoc>;
  /** 读取云端 → 合并本地 → 写回;返回实际落库的文档(调用方需用它刷新界面)。 */
  save(doc: GithubShowDoc): Promise<GithubShowDoc>;
  /** 登录态显示用;cloud store 场景返回 'logged-in'。 */
  readonly authState: 'logged-out' | 'logged-in' | 'syncing' | 'error';
}

/** KV 不存在:首次使用 / 还没建过 github-show。 */
function isMissingKeyError(e: unknown): boolean {
  return e instanceof ApiError && (e.code === 50 || e.code === 404);
}

/**
 * 建一个 github-show 持久化实例。
 * 两个方法都是独立闭包,不依赖 `this` —— 调用方常解构使用。
 */
export function createGithubShowStore(): GithubShowStoreLite {
  async function load(): Promise<GithubShowDoc> {
    let item;
    try {
      item = await kvV1Service.get({ key: GITHUB_SHOW_KV_KEY });
    } catch (e) {
      if (isMissingKeyError(e)) return emptyDoc();
      // 网络 / 鉴权 / 5xx:必须让上层知道,不能假装"云端是空的"
      throw e instanceof Error ? e : new Error(String(e));
    }
    try {
      return parseDoc(JSON.parse(item.value));
    } catch {
      // value 不是合法 JSON → 兜底空文档,不崩
      return emptyDoc();
    }
  }

  async function save(doc: GithubShowDoc): Promise<GithubShowDoc> {
    // 读-合并-写:把远端其它设备的修改并进来再落库。
    // 读取失败时直接抛错 —— 宁可不写,也不要用本地旧数据覆盖云端。
    const remote = await load();
    const { doc: merged } = mergeDocs(doc, remote);

    // 合并结果与云端完全一致 → 无需写(避免每 600ms 一次空写入)
    if (JSON.stringify(merged) === JSON.stringify(remote)) return merged;

    await kvV1Service.set({
      key: GITHUB_SHOW_KV_KEY,
      value: JSON.stringify(merged),
      tags: [...GITHUB_SHOW_TAGS],
      ttl: 0,
    });
    return merged;
  }

  return { load, save, authState: 'logged-in' };
}
