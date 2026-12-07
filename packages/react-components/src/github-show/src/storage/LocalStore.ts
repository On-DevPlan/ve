// src/storage/LocalStore.ts —— 游客模式的本地存储(降级通道)。
//
// 未登录时(无 JWT token)数据只落在 localStorage;登录后由 useGithubShow
// 与云端文档合并上传,成功后清掉本地副本(见 hook 的游客接管流程)。
// 与 shortcut-library 的 LSStore 同思路,但这里整份文档(JSON blob)一个 key,
// 不做增量。

import type { GithubShowDoc } from '@api/components/github-show/types';
import { emptyDoc } from '@api/components/github-show/types';
import { parseDoc } from '@api/components/github-show/docSchema';
import { mergeDocs } from '@api/components/github-show/merge';

export const GITHUB_SHOW_LS_KEY = 'sl-github-show:v1';

export class LocalGithubShowStore {
  /**
   * 同步读取(内部用)。save 走读-合并-写,读与写必须在同一个 tick 内完成 ——
   * 如果中间 await,页面卸载/测试清理可能在 await 之后、setItem 之前清掉
   * localStorage,旧 doc 又会被写回去(真实的竞态,不只是测试问题)。
   */
  private readSync(): GithubShowDoc {
    try {
      const raw = localStorage.getItem(GITHUB_SHOW_LS_KEY);
      if (!raw) return emptyDoc();
      return parseDoc(JSON.parse(raw));
    } catch {
      // 无数据 / 脏数据 → 兜底空文档,不崩
      return emptyDoc();
    }
  }

  async load(): Promise<GithubShowDoc> {
    return this.readSync();
  }

  /**
   * 读-合并-写。游客模式没有云端版本号,但同一浏览器的多个标签页共用
   * localStorage:如果直接盲写,一个标签页 600ms 前的旧 pending 会覆盖
   * 另一个标签页刚写入的新内容。先读当前值再合并,和云端 save 同语义。
   */
  async save(doc: GithubShowDoc): Promise<GithubShowDoc> {
    const current = this.readSync();
    const { doc: merged } = mergeDocs(doc, current);
    localStorage.setItem(GITHUB_SHOW_LS_KEY, JSON.stringify(merged));
    return merged;
  }

  /** 清空本地游客副本(游客数据成功合并进云端后调用)。 */
  clear(): void {
    try {
      localStorage.removeItem(GITHUB_SHOW_LS_KEY);
    } catch {
      /* 隐私模式 / quota:忽略 */
    }
  }

  /** 解析另一个标签页 storage 事件里的原始 JSON(脏数据兜底空文档)。 */
  parse(raw: string): GithubShowDoc {
    try {
      return parseDoc(JSON.parse(raw));
    } catch {
      return emptyDoc();
    }
  }
}
