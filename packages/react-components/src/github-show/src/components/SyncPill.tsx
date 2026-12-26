// src/components/SyncPill.tsx —— 顶部同步状态条。
// 三种场景:游客(本机保存 + 登录入口)、云端(保存中 / 已同步 / 同步失败重试)。
//
// v1.6.0(多端同步)起显示「最近同步时间」与手动同步入口:多端同步是轮询 +
// 事件驱动的,用户需要能看到数据是什么时候对齐的,而不是只有一个模糊的「已同步」。

import type { GithubShowStatus, SyncStatus } from '../hooks/useGithubShow';

interface SyncPillProps {
  status: GithubShowStatus;
  syncStatus: SyncStatus;
  isLoggedIn: boolean;
  /** 最近一次成功同步 / 保存的时间(ms);null = 尚未同步过 */
  lastSyncedAt: number | null;
  onLogin: () => void;
  onRetry: () => void;
  onSyncNow: () => void;
  onReload: () => void;
}

/** 只显示时分,跨天补月-日,避免顶栏被长日期撑开。 */
function formatSyncedAt(at: number): string {
  const d = new Date(at);
  const now = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === now.toDateString()) return hm;
  return `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')} ${hm}`;
}

export default function SyncPill({
  status,
  syncStatus,
  isLoggedIn,
  lastSyncedAt,
  onLogin,
  onRetry,
  onSyncNow,
  onReload,
}: SyncPillProps) {
  if (status === 'loading') {
    return <span className="sl-gh-pill">加载中…</span>;
  }
  // 区分「没读上来」和「没存上去」:前者重试保存毫无意义,必须重新加载
  if (status === 'error') {
    return (
      <button type="button" className="sl-gh-pill sl-gh-pill--error" onClick={onReload}>
        数据加载失败 · 重新加载
      </button>
    );
  }
  if (!isLoggedIn) {
    return (
      <span
        className="sl-gh-pill sl-gh-pill--guest"
        title="未登录时数据只保存在本机浏览器;登录后多端自动同步"
      >
        {/* 移动端短标签:窄屏工具栏一行要放下全部控件 */}
        <span className="sl-gh-pill__label-long">游客模式 · 本机保存</span>
        <span className="sl-gh-pill__label-short">游客</span>
        <button type="button" className="sl-gh-pill__btn" onClick={onLogin}>
          登录
        </button>
      </span>
    );
  }
  if (syncStatus === 'saving') {
    return <span className="sl-gh-pill">保存中…</span>;
  }
  if (syncStatus === 'error') {
    return (
      <button type="button" className="sl-gh-pill sl-gh-pill--error" onClick={onRetry}>
        同步失败 · 点击重试
      </button>
    );
  }
  return (
    <span className="sl-gh-pill sl-gh-pill--ok" title="登录后数据会同步到云端,并自动合并其它设备的修改">
      已同步
      {lastSyncedAt != null && (
        <span className="sl-gh-pill__time">{formatSyncedAt(lastSyncedAt)}</span>
      )}
      <button
        type="button"
        className="sl-gh-pill__sync"
        onClick={onSyncNow}
        aria-label="立即同步"
        title="立即从云端拉取最新数据"
      >
        刷新
      </button>
    </span>
  );
}