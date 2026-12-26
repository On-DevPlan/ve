// src/hooks/useGithubShow.ts —— github-show 数据层 React 适配。
//
// 数据落点由三层决定(从高到低优先级):
//   1) URL 公开分享参数 `?groupId=<必填>[&key=<可选>]` —— PublicStore(只读)
//      任何人(匿名)都能访问别人公开的 github-show,直接渲染分享视图;
//      不写回。所有 mutate() 在 readOnly=true 时都是 no-op。
//   2) 已登录(token 存在且 jwtAuthState === 'logged-in')→ cloud store
//      (createGithubShowStore,经 kvV1 单 key 'github-show' 存取,整库 JSON blob)
//   3) 游客(无 token)→ LocalGithubShowStore(本地缓存),登录后合并回云端
//
// 多端同步(2026-12,v1.5.0):
//   - 保存 = 读云端 → mergeDocs(本地, 云端) → 写回 → 用合并结果刷新界面。
//     两台设备同时编辑不会整份互相覆盖,删除靠墓碑防复活。
//   - 拉到其它设备的修改:窗口重新可见 / 获得焦点 / 每 20s 轮询 / 同源标签页
//     BroadcastChannel 通知;公开分享模式不轮询。
//   - 游客 → 登录:把本地游客文档与云端文档合并后上传,成功后清掉游客本地副本
//     —— 副本已并入云端,留着会在下次登录时被重复合并(甚至把已删的行带回来)。
//   - 保存策略:每次变更 600ms debounce 后整体写回;页面隐藏 / 关闭时 flush。

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GithubShowColumn, GithubShowDoc, GithubShowLink, GithubShowRow } from '@api/components/github-show/types';
import { emptyActivity, emptyDoc, emptyTombstones } from '@api/components/github-show/types';
import {
  createGithubShowStore,
  type GithubShowStoreLite,
} from '@api/components/github-show/createGithubShowStore';
import {
  hasContent,
  mergeDocs,
  totalMergedEntries,
  type MergeStats,
} from '@api/components/github-show/merge';
import { LocalGithubShowStore, GITHUB_SHOW_LS_KEY } from '../storage/LocalStore';
import { PublicGithubShowStore } from '../storage/PublicStore';
import { readPublicParamsFromUrl, buildShareUrl } from '../utils/shareLink';
import { normalizeRepoUrl } from '../utils/repo';
import type { GithubShowImportParseResult } from '../engine/import-parser';
import { useJwtAuth } from './useAuth';

export type GithubShowStatus = 'loading' | 'ready' | 'error';
export type SyncStatus = 'idle' | 'saving' | 'synced' | 'error';

type PersistStore = GithubShowStoreLite | LocalGithubShowStore | PublicGithubShowStore;

/** 导入时按列名自动选类型的自定义列(数字列可排序/右对齐)。 */
const NUMBER_COLUMN_TITLES = new Set(['commits', 'stars']);

/** 云端轮询间隔:20s。够快让「另一台设备刚改完」几乎立刻可见,又不会打爆接口。 */
const SYNC_POLL_MS = 20_000;
/** 合并提示(「已合并其它设备的 N 项修改」)展示时长。 */
const MERGE_NOTICE_MS = 4000;
/** 跨标签页同步通道名。 */
const SYNC_CHANNEL = 'sl-github-show:sync';

function freshId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** TOML 批量导入的结果统计(ImportModal 展示用)。 */
export interface GithubShowImportStats {
  rowsAdded: number;
  columnsCreated: number;
  rowsSkipped: number;
  /** 本次导入写入的每日贡献条数 */
  activityDays: number;
  /** 本次导入新增的头部链接数 */
  linksAdded: number;
  errors: string[];
}

/** 一次同步动作带给 UI 的信息。 */
export interface MergeNotice {
  /** 合并进来的条目数(新增 + 修改 + 删除) */
  count: number;
  at: number;
}

export function useGithubShow() {
  const auth = useJwtAuth();

  // URL 公开分享参数:在首次 render 同步读取(window.location.search 已就绪),
  // 之后整个 hook 生命周期固定 —— 避免登录态切换 / 路由变化导致模式反复跳变。
  const publicParamsRef = useRef(readPublicParamsFromUrl());
  const publicParams = publicParamsRef.current; // null | {key, groupId}

  // store 实例用 ref 缓存,身份跨渲染稳定
  const cloudStoreRef = useRef<GithubShowStoreLite | null>(null);
  const localStoreRef = useRef<LocalGithubShowStore | null>(null);
  const publicStoreRef = useRef<PublicGithubShowStore | null>(null);
  const getCloudStore = useCallback(() => {
    if (!cloudStoreRef.current) cloudStoreRef.current = createGithubShowStore();
    return cloudStoreRef.current;
  }, []);
  const getLocalStore = useCallback(() => {
    if (!localStoreRef.current) localStoreRef.current = new LocalGithubShowStore();
    return localStoreRef.current;
  }, []);
  const getPublicStore = useCallback(() => {
    if (!publicStoreRef.current && publicParams) {
      publicStoreRef.current = new PublicGithubShowStore(publicParams);
    }
    return publicStoreRef.current!;
  }, [publicParams]);

  const [doc, setDoc] = useState<GithubShowDoc>(() => emptyDoc());
  const [status, setStatus] = useState<GithubShowStatus>('loading');
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle');
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [mergeNotice, setMergeNotice] = useState<MergeNotice | null>(null);
  /** 手动重载用:自增后触发 load effect 重新跑一遍。 */
  const [reloadKey, setReloadKey] = useState(0);

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 本机最后一次「云端已知内容」的 JSON:用于判断轮询到的远端是否有变化。 */
  const lastRemoteJsonRef = useRef<string>('');
  /** 本机最后一次成功落盘的 JSON(含合并结果):避免无变化重复写。 */
  const lastSavedJsonRef = useRef<string>('');
  const pendingRef = useRef<{ doc: GithubShowDoc; store: PersistStore } | null>(null);
  const savingRef = useRef(false);
  const pullingRef = useRef(false);
  const mountedRef = useRef(true);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);
  /** 本次登录是否正在把游客本地副本合并进云端(成功后清本地副本)。 */
  const migrationSaveRef = useRef(false);

  // 三态优先级:publicParams > isLoggedIn > anonymous(local)
  // 公开分享模式下,即使已登录也走 PublicStore(看的是别人分享的 KV),不走自己的 cloud store
  const isLoggedIn = auth.jwtAuthState === 'logged-in' && !!auth.token;
  const isCloud = isLoggedIn && !publicParams;
  const activeStore: PersistStore = publicParams
    ? getPublicStore()
    : isLoggedIn
      ? getCloudStore()
      : getLocalStore();

  // 用 ref 暴露最新值给异步回调,避免闭包拿到旧 store / 旧登录态
  const activeStoreRef = useRef(activeStore);
  activeStoreRef.current = activeStore;
  const isCloudRef = useRef(isCloud);
  isCloudRef.current = isCloud;

  const docRef = useRef(doc);
  useEffect(() => { docRef.current = doc; }, [doc]);
  const statusRef = useRef(status);
  statusRef.current = status;

  const showMergeNotice = useCallback((stats: MergeStats) => {
    const count = totalMergedEntries(stats);
    if (count <= 0) return;
    setMergeNotice({ count, at: Date.now() });
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setMergeNotice(null);
    }, MERGE_NOTICE_MS);
  }, []);

  /** 保存到当前 store;云端 save 内部会先读远端再合并写回。 */
  const runSave = useCallback(async (next: GithubShowDoc, store: PersistStore) => {
    if (store !== activeStoreRef.current) return; // 模式已切换,丢弃过期写入
    // 上一次保存还没结束(慢网络)→ 推迟到它结束后再写,避免两次读-合并-写交叉
    if (savingRef.current) {
      pendingRef.current = { doc: next, store };
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        const p = pendingRef.current;
        if (p) void runSave(p.doc, p.store);
      }, 600);
      return;
    }
    const json = JSON.stringify(next);
    // 去重只在本机视角和云端视角都"已经是这份内容"时才成立。
    // 只看 lastSaved 会漏掉一种真实场景:本机墓碑清掉了云端旧行,本机内容
    // 没变但云端仍是脏的 —— 此时必须让 cloud store 走读-合并-写去清理云端。
    if (
      json === lastSavedJsonRef.current &&
      (!isCloudRef.current || json === lastRemoteJsonRef.current)
    ) {
      pendingRef.current = null;
      setSyncStatus('synced');
      return;
    }
    savingRef.current = true;
    setSyncStatus('saving');
    try {
      const written = await store.save(next);
      if (!mountedRef.current) return;
      const writtenJson = JSON.stringify(written);
      lastSavedJsonRef.current = writtenJson;
      // 云端 save 已经把远端内容并进来了;记录为「已知远端」防止轮询重复合并
      if (isCloudRef.current) lastRemoteJsonRef.current = writtenJson;

      // 保存期间用户可能又改了:以当前 docRef 为准再合并一次,避免回跳
      const current = docRef.current;
      const { doc: reconciled, stats, changed } = mergeDocs(current, written);
      let rescheduled = false;
      if (changed) {
        docRef.current = reconciled;
        setDoc(reconciled);
        showMergeNotice(stats);
        // 本机仍有未落盘内容(或合并产生新内容)→ 再排一次保存
        if (JSON.stringify(reconciled) !== writtenJson) {
          pendingRef.current = { doc: reconciled, store };
          if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
          saveTimerRef.current = setTimeout(() => {
            const p = pendingRef.current;
            if (p) void runSave(p.doc, p.store);
          }, 600);
          rescheduled = true;
        }
      }
      // 注意:有后续保存时不能清 pendingRef,否则定时器拿到 null,保存期间的新编辑会丢
      if (!rescheduled) pendingRef.current = null;
      setSyncStatus(rescheduled ? 'saving' : 'synced');
      setLastSyncedAt(Date.now());
      // 通知其它标签页刷新(cloud 模式靠 BroadcastChannel,local 模式还有 storage 事件)
      try {
        channelRef.current?.postMessage({ type: 'saved', at: Date.now() });
      } catch {
        /* 通道关闭 / 不支持:忽略 */
      }
    } catch (e) {
      console.error('[useGithubShow] save failed:', errorMessage(e));
      if (mountedRef.current) {
        setSyncStatus('error');
        // 保留待保存内容,等用户点重试
        pendingRef.current = { doc: next, store };
      }
    } finally {
      savingRef.current = false;
    }
  }, [showMergeNotice]);

  const scheduleSave = useCallback((next: GithubShowDoc, store: PersistStore) => {
    pendingRef.current = { doc: next, store };
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    setSyncStatus('saving');
    saveTimerRef.current = setTimeout(() => {
      const pending = pendingRef.current;
      if (pending) void runSave(pending.doc, pending.store);
    }, 600);
  }, [runSave]);

  /** 主动拉取一次云端 / 本地最新内容并与本机合并。 */
  const pull = useCallback(async () => {
    if (publicParams) return;
    if (pullingRef.current || savingRef.current) return;
    pullingRef.current = true;
    try {
      const store = activeStoreRef.current;
      const remote = await store.load();
      if (!mountedRef.current) return;
      // 首次加载失败后,手动同步/轮询只要成功读到数据,就应退出错误页
      if (statusRef.current === 'error') {
        statusRef.current = 'ready';
        setStatus('ready');
      }
      const remoteJson = JSON.stringify(remote);

      if (isCloudRef.current) {
        // 云端轮询:内容没变就什么都不做(避免每 20s 触发一次 state 更新)
        if (remoteJson === lastRemoteJsonRef.current) {
          // 远端没变:不要在这里改状态。
          // 之前这里看到 pendingRef 就置 'saving',但保存失败后 pending 会一直留着、
          // 定时器已经不存在 —— 结果「同步失败·重试」被换成永不结束的「保存中…」。
          // 状态由保存流程自己维护:排队中 = saving,失败 = error,完成 = synced。
          return;
        }
        lastRemoteJsonRef.current = remoteJson;
      }

      const { doc: merged, stats, changed } = mergeDocs(docRef.current, remote);
      const mergedJson = JSON.stringify(merged);

      if (changed) {
        docRef.current = merged;
        setDoc(merged);
        if (isCloudRef.current) showMergeNotice(stats);
      }

      if (isCloudRef.current) {
        // 关键:即使相对本机没有变化(changed=false),只要合并结果与云端不同,
        // 也要写回。典型场景:本机有墓碑、云端还留着已被删除的旧行 ——
        // 本地展示是对的,但云端不清理,下一个新设备读云端就会看到"复活"的行。
        if (mergedJson !== remoteJson) {
          scheduleSave(merged, store);
        } else {
          setSyncStatus('synced');
          setLastSyncedAt(Date.now());
        }
      } else if (changed) {
        // 游客 / 本地模式:storage 已经是远端内容的来源,不需要再写回
        setSyncStatus('synced');
        setLastSyncedAt(Date.now());
      }
    } catch (e) {
      // 拉取失败不把界面打成错误态(本地内容仍可编辑);保存路径会单独报错
      console.warn('[useGithubShow] pull failed:', errorMessage(e));
    } finally {
      pullingRef.current = false;
    }
  }, [publicParams, scheduleSave, showMergeNotice]);

  const pullRef = useRef(pull);
  pullRef.current = pull;

  // ── 启动 + 模式切换:先拉远端,登录时顺带接管游客本地数据 ──────────
  useEffect(() => {
    let cancelled = false;
    void reloadKey; // 手动重载触发重跑(值本身不参与逻辑)
    setStatus('loading');
    (async () => {
      try {
        const store = activeStoreRef.current;
        const remoteLoaded = await store.load();
        if (cancelled) return;
        let loaded = remoteLoaded;
        let needsUpload = false;

        // 登录模式启动:把本机可能的游客数据并进云端。
        // 两个来源都要:localStorage(上次游客会话落盘的)+ docRef(当前界面上
        // 还没到 600ms debounce 的编辑)。只合 localStorage 会在「编辑后立刻登录」
        // 时吞掉最后一次输入。
        if (store !== getLocalStore() && !publicParams) {
          const local = await getLocalStore().load();
          if (cancelled) return;
          let merged = remoteLoaded;
          if (hasContent(local)) {
            merged = mergeDocs(merged, local).doc;
          }
          if (hasContent(docRef.current)) {
            merged = mergeDocs(merged, docRef.current).doc;
          }
          if (JSON.stringify(merged) !== JSON.stringify(remoteLoaded)) {
            loaded = merged;
            needsUpload = true;
          } else if (hasContent(local)) {
            // 游客副本没有带来新内容 → 云端已经包含它,直接清掉
            getLocalStore().clear();
          }
        }

        docRef.current = loaded;
        setDoc(loaded);
        // 基准记在「远端原样」上:这样游客数据合并出的 doc 会被视为待上传
        lastSavedJsonRef.current = JSON.stringify(remoteLoaded);
        if (isCloudRef.current) lastRemoteJsonRef.current = JSON.stringify(remoteLoaded);
        setSyncStatus('synced');
        setLastSyncedAt(Date.now());
        setStatus('ready');

        // 有游客数据待接管 → 立即排一次保存(保存成功后再清本地副本)
        if (needsUpload) {
          migrationSaveRef.current = true;
          scheduleSave(loaded, store);
        }
      } catch (e) {
        const msg = errorMessage(e);
        console.error('[useGithubShow] load failed:', msg);
        if (cancelled) return;
        // 读取失败不落空文档到界面之外:保持错误态,禁止用空数据覆盖云端
        setDoc(emptyDoc());
        setStatus('error');
        setSyncStatus('error');
        pendingRef.current = null;
      }
    })();
    return () => { cancelled = true; };
  }, [activeStore, getLocalStore, publicParams, scheduleSave, reloadKey]);

  // 游客本地副本在云端落库成功后清掉(副本已并入云端,留着会重复合并)。
  // migrationSaveRef 只由上面的游客接管流程置位;runSave 成功清 pending 后,
  // syncStatus 变 synced 即表示合并结果已落库。
  useEffect(() => {
    if (syncStatus !== 'synced' || !isCloud || !migrationSaveRef.current) return;
    if (pendingRef.current || savingRef.current) return;
    migrationSaveRef.current = false;
    getLocalStore().clear();
  }, [syncStatus, isCloud, getLocalStore]);

  // ── 多端 / 多标签页刷新 ────────────────────────────────
  useEffect(() => {
    if (publicParams) return;

    // 1) BroadcastChannel:同源其它标签页保存后立即拉一次(cloud 走远端,local 走 LS)
    //    用 window.BroadcastChannel 而不是全局同名 —— Node 运行时也暴露了
    //    BroadcastChannel(测试环境会拿到它),其句柄会拖住进程退出;
    //    这里只关心浏览器同源标签页通道。
    if (typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function') {
      const channel = new window.BroadcastChannel(SYNC_CHANNEL);
      channelRef.current = channel;
      channel.onmessage = () => { void pullRef.current(); };
    }

    // 2) 窗口重新可见 / 获得焦点 / 网络恢复:立刻拉一次
    const onVisible = () => {
      if (document.visibilityState === 'visible') void pullRef.current();
    };
    const onOnline = () => { void pullRef.current(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('online', onOnline);

    // 3) 云端每 20s 轮询(仅登录 + 可见,避免后台标签页空转)
    const timer =
      isCloud
        ? setInterval(() => {
            if (document.visibilityState === 'visible') void pullRef.current();
          }, SYNC_POLL_MS)
        : null;

    return () => {
      channelRef.current?.close();
      channelRef.current = null;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('online', onOnline);
      if (timer) clearInterval(timer);
    };
  }, [isCloud, publicParams]);

  // 游客模式:另一个标签页写 localStorage 时(storage 事件只在其它标签页触发)
  useEffect(() => {
    if (isCloud || publicParams) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key !== GITHUB_SHOW_LS_KEY || !e.newValue) return;
      try {
        const remote = getLocalStore().parse(e.newValue);
        const { doc: merged, stats, changed } = mergeDocs(docRef.current, remote);
        if (!changed) return;
        docRef.current = merged;
        setDoc(merged);
        showMergeNotice(stats);
        setSyncStatus('synced');
        setLastSyncedAt(Date.now());
      } catch {
        /* 脏数据:忽略 */
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [isCloud, publicParams, getLocalStore, showMergeNotice]);

  // ── 变更 → debounce 保存 ──────────────────────────────
  const mutate = useCallback(
    (updater: (prev: GithubShowDoc) => GithubShowDoc) => {
      if (publicParams) return docRef.current;
      const next = updater(docRef.current);
      docRef.current = next;
      setDoc(next);
      scheduleSave(next, activeStoreRef.current);
      return next;
    },
    [publicParams, scheduleSave],
  );

  // 页面隐藏 / 关闭:把 debounce 中的内容尽量落盘。
  // localStorage 是同步写,pagehide 里调用即可完成;云端请求在页面销毁后
  // 可能来不及完成 —— 未落盘的编辑会留在本机内存里随页面一起丢失
  // (不做跨会话 pending 持久化,避免把旧编辑在下次进入时意外写回)。
  useEffect(() => {
    const flush = () => {
      const pending = pendingRef.current;
      if (!pending) return;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      void runSave(pending.doc, pending.store);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [runSave]);

  // 卸载:清 timer + flush 未落盘的待保存内容
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      const pending = pendingRef.current;
      if (pending) {
        const json = JSON.stringify(pending.doc);
        if (json !== lastSavedJsonRef.current) {
          void pending.store.save(pending.doc).catch(() => { /* 尽力而为 */ });
        }
      }
    };
  }, []);

  // ── CRUD ──────────────────────────────────────────────

  const addRow = useCallback(
    (
      partial?: Partial<
        Pick<GithubShowRow, 'repoUrl' | 'name' | 'highlights' | 'insights' | 'output' | 'values'>
      >,
    ): GithubShowRow | null => {
      if (publicParams) return null;
      const now = Date.now();
      const row: GithubShowRow = {
        id: freshId(),
        repoUrl: partial?.repoUrl ?? '',
        name: partial?.name ?? '',
        highlights: partial?.highlights ?? '',
        insights: partial?.insights ?? '',
        output: partial?.output ?? '',
        values: partial?.values ?? {},
        createdAt: now,
        updatedAt: now,
      };
      mutate((prev) => ({
        ...prev,
        meta: { ...prev.meta, updatedAt: now },
        rows: [...prev.rows, row],
      }));
      return row;
    },
    [mutate, publicParams],
  );

  const updateRow = useCallback(
    (
      id: string,
      patch: Partial<
        Pick<GithubShowRow, 'repoUrl' | 'name' | 'highlights' | 'insights' | 'output' | 'values'>
      >,
    ) => {
      if (publicParams) return;
      const now = Date.now();
      mutate((prev) => ({
        ...prev,
        meta: { ...prev.meta, updatedAt: now },
        rows: prev.rows.map((r) => (r.id === id ? { ...r, ...patch, updatedAt: now } : r)),
      }));
    },
    [mutate, publicParams],
  );

  const deleteRow = useCallback(
    (id: string) => {
      if (publicParams) return;
      const now = Date.now();
      mutate((prev) => {
        const tombstones = prev.tombstones ?? emptyTombstones();
        return {
          ...prev,
          meta: { ...prev.meta, updatedAt: now },
          rows: prev.rows.filter((r) => r.id !== id),
          tombstones: {
            ...tombstones,
            rows: { ...tombstones.rows, [id]: now },
          },
        };
      });
    },
    [mutate, publicParams],
  );

  /** 调整行顺序:dir = -1 上移,1 下移(与相邻行交换)。顺序即 doc.rows 数组序,随保存同步。 */
  const moveRow = useCallback(
    (id: string, dir: -1 | 1) => {
      if (publicParams) return;
      const now = Date.now();
      mutate((prev) => {
        const idx = prev.rows.findIndex((r) => r.id === id);
        const target = idx + dir;
        if (idx < 0 || target < 0 || target >= prev.rows.length) return prev;
        const rows = prev.rows.slice();
        [rows[idx], rows[target]] = [rows[target], rows[idx]];
        return { ...prev, meta: { ...prev.meta, updatedAt: now }, rows };
      });
    },
    [mutate, publicParams],
  );

  /** 拖拽落点(v1.6.30):把 id 行移动到 toIdx(原始数组下标语义,内部先摘除再插入)。 */
  const moveRowTo = useCallback(
    (id: string, toIdx: number) => {
      if (publicParams) return;
      const now = Date.now();
      mutate((prev) => {
        const from = prev.rows.findIndex((r) => r.id === id);
        if (from < 0) return prev;
        const target = Math.max(0, Math.min(prev.rows.length - 1, toIdx));
        if (target === from) return prev;
        const rows = prev.rows.slice();
        const [moved] = rows.splice(from, 1);
        rows.splice(target, 0, moved);
        return { ...prev, meta: { ...prev.meta, updatedAt: now }, rows };
      });
    },
    [mutate, publicParams],
  );

  // ── 自定义列 ──────────────────────────────────────────

  const addColumn = useCallback(
    (title: string, type: 'text' | 'multi-select' | 'number'): string | null => {
      if (publicParams) return null;
      const now = Date.now();
      const colId = freshId();
      const column: GithubShowColumn = {
        id: colId,
        title: title.trim() || '未命名',
        type,
        createdAt: now,
        updatedAt: now,
        hiddenInDisplay: false,
      };
      mutate((prev) => ({
        ...prev,
        meta: { ...prev.meta, updatedAt: now },
        columns: [...prev.columns, column],
      }));
      return colId;
    },
    [mutate, publicParams],
  );

  const renameColumn = useCallback(
    (colId: string, title: string) => {
      if (publicParams) return;
      const now = Date.now();
      mutate((prev) => ({
        ...prev,
        meta: { ...prev.meta, updatedAt: now },
        columns: prev.columns.map((c) =>
          c.id === colId ? { ...c, title: title.trim() || c.title, updatedAt: now } : c,
        ),
      }));
    },
    [mutate, publicParams],
  );

  /** 切换自定义列在展示页的显示状态(编辑页始终显示)。 */
  const toggleColumnVisibility = useCallback(
    (colId: string, hiddenInDisplay: boolean) => {
      if (publicParams) return;
      const now = Date.now();
      mutate((prev) => ({
        ...prev,
        meta: { ...prev.meta, updatedAt: now },
        columns: prev.columns.map((c) =>
          c.id === colId ? { ...c, hiddenInDisplay, updatedAt: now } : c,
        ),
      }));
    },
    [mutate, publicParams],
  );

  const deleteColumn = useCallback(
    (colId: string) => {
      if (publicParams) return;
      const now = Date.now();
      mutate((prev) => {
        const tombstones = prev.tombstones ?? emptyTombstones();
        const widths = { ...(prev.widths ?? {}) };
        // 同步清宽度:防止删除自定义列后 widths 里残留孤儿键
        delete widths[colId];
        return {
          ...prev,
          meta: { ...prev.meta, updatedAt: now },
          columns: prev.columns.filter((c) => c.id !== colId),
          // 只清理该列的值,不动 row.updatedAt —— 否则删列会把所有行抬成"最新",
          // 合并时整行覆盖另一台设备对这些行的并发编辑(行级 LWW 的放大伤害)。
          // 对端较新的行即使带回了该列值,mergeDocs 也会按"列已删"清掉孤儿值。
          rows: prev.rows.map((r) => {
            if (!(colId in r.values)) return r;
            const values = { ...r.values };
            delete values[colId];
            return { ...r, values };
          }),
          widths,
          tombstones: {
            ...tombstones,
            columns: { ...tombstones.columns, [colId]: now },
          },
        };
      });
    },
    [mutate, publicParams],
  );

  /**
   * 持久化某列宽(像素)。colId 用稳定 id(BUILTIN_COLUMN_IDS.* 或自定义列 c.id)。
   * 公开分享模式不允许修改;展示页公开模式的拖拽是会话级存 ref,不经过这里。
   */
  const setColumnWidth = useCallback(
    (colId: string, width: number) => {
      if (publicParams) return;
      const now = Date.now();
      mutate((prev) => ({
        ...prev,
        meta: { ...prev.meta, updatedAt: now },
        widths: { ...(prev.widths ?? {}), [colId]: Math.round(width) },
      }));
    },
    [mutate, publicParams],
  );

  /** 覆盖头部外链(ProfileLinks 编辑弹窗保存)。 */
  const setLinks = useCallback(
    (links: GithubShowLink[]) => {
      if (publicParams) return;
      const now = Date.now();
      const cleaned = links
        .map((l) => ({ label: (l.label || l.url).trim(), url: l.url.trim() }))
        .filter((l) => /^https?:\/\//i.test(l.url));
      mutate((prev) => ({
        ...prev,
        meta: { ...prev.meta, updatedAt: now },
        links: cleaned,
      }));
    },
    [mutate, publicParams],
  );

  const setCellValue = useCallback(
    (rowId: string, colId: string, value: string) => {
      if (publicParams) return;
      const now = Date.now();
      mutate((prev) => ({
        ...prev,
        meta: { ...prev.meta, updatedAt: now },
        rows: prev.rows.map((r) =>
          r.id === rowId
            ? { ...r, values: { ...r.values, [colId]: value }, updatedAt: now }
            : r,
        ),
      }));
    },
    [mutate, publicParams],
  );

  // 保存失败后手动重试(把当前 doc 立即再存一次)—— 公开模式无意义但保留签名
  const retrySave = useCallback(() => {
    if (publicParams) return;
    scheduleSave(docRef.current, activeStoreRef.current);
  }, [scheduleSave, publicParams]);

  /** 读取失败后手动重载(重新走 load → 接管游客数据)。 */
  const reload = useCallback(() => {
    if (publicParams) return;
    setReloadKey((k) => k + 1);
  }, [publicParams]);

  // ── TOML 批量导入 ─────────────────────────────────────

  const importProjects = useCallback(
    (parsed: GithubShowImportParseResult): GithubShowImportStats => {
      if (publicParams) {
        return {
          rowsAdded: 0, columnsCreated: 0, rowsSkipped: 0, activityDays: 0, linksAdded: 0,
          errors: ['公开分享模式只读,不能导入'],
        };
      }
      const now = Date.now();
      const prev = docRef.current;

      // 1) 待新建列:解析器汇总的列名(文件内已去重)。与现有列同名的不重复建。
      const existingTitles = new Set(prev.columns.map((c) => c.title));
      const createdTitles = parsed.pendingColumnTitles.filter((t) => !existingTitles.has(t));
      const titleToColId = new Map<string, string>();
      const newColumns = createdTitles.map((title) => {
        const colId = freshId();
        titleToColId.set(title, colId);
        const type = NUMBER_COLUMN_TITLES.has(title.toLowerCase()) ? ('number' as const) : ('text' as const);
        return { id: colId, title, type, createdAt: now, updatedAt: now, hiddenInDisplay: false };
      });

      // 2) 与现有行按归一化链接去重
      const existingUrls = new Set(prev.rows.map((r) => normalizeRepoUrl(r.repoUrl)));

      const addedRows: GithubShowRow[] = [];
      let rowsSkipped = 0;
      for (const p of parsed.projects) {
        const url = normalizeRepoUrl(p.repoUrl);
        if (!url || existingUrls.has(url)) {
          rowsSkipped += 1;
          continue;
        }
        existingUrls.add(url);
        // pendingValues 的列名 → 新列 id;解析期已匹配现有列的 p.values 原样合并
        const values: Record<string, string> = { ...p.values };
        for (const [title, value] of Object.entries(p.pendingValues)) {
          const colId = titleToColId.get(title);
          if (colId) values[colId] = value;
        }
        addedRows.push({
          id: freshId(),
          repoUrl: url,
          name: p.name,
          highlights: p.highlights,
          insights: p.insights,
          output: p.output,
          values,
          createdAt: now,
          updatedAt: now,
        });
      }

      // 3) 头部外链:按 url 去重追加(已有链接保留)
      const existingLinkUrls = new Set((prev.links ?? []).map((l) => l.url));
      const newLinks = (parsed.links ?? []).filter((l) => !existingLinkUrls.has(l.url));
      const mergedLinks = [...(prev.links ?? []), ...newLinks];

      // 4) 每日贡献 / 总贡献 / 总 commits:导入覆盖同日、保留旧日期
      const activityDays = Object.keys(parsed.activity ?? {}).length;
      const hasActivity = activityDays > 0 || parsed.profile !== undefined;
      const mergedActivity = hasActivity
        ? {
            ...(prev.activity ?? emptyActivity()),
            ...(parsed.profile?.login ? { login: parsed.profile.login } : {}),
            ...(parsed.profile?.totalContributions !== undefined
              ? { totalContributions: parsed.profile.totalContributions }
              : {}),
            ...(parsed.profile?.totalCommits !== undefined
              ? { totalCommits: parsed.profile.totalCommits }
              : {}),
            daily: { ...(prev.activity?.daily ?? {}), ...(parsed.activity ?? {}) },
            updatedAt: now,
          }
        : prev.activity;

      if (addedRows.length === 0 && newColumns.length === 0 && newLinks.length === 0 && !hasActivity) {
        // 无可写入内容(全部重复 / 全部缺链接)→ 不动 doc
        return {
          rowsAdded: 0, columnsCreated: 0, rowsSkipped, activityDays: 0, linksAdded: 0,
          errors: [...parsed.errors],
        };
      }

      // 5) 单次 mutate 提交:一次 setDoc + 一次 600ms debounce save
      mutate((cur) => ({
        ...cur,
        meta: { ...cur.meta, updatedAt: now },
        columns: [...cur.columns, ...newColumns],
        rows: [...cur.rows, ...addedRows],
        links: mergedLinks,
        activity: mergedActivity,
      }));

      return {
        rowsAdded: addedRows.length,
        columnsCreated: newColumns.length,
        rowsSkipped,
        activityDays,
        linksAdded: newLinks.length,
        errors: [...parsed.errors],
      };
    },
    [mutate, publicParams],
  );

  // ── 公开分享信息(供 UI 顶部 banner / 「复制分享链接」按钮)────────────
  const readOnly = publicParams !== null;
  const shareUrl = useMemo(
    () => (publicParams ? buildShareUrl(publicParams) : ''),
    [publicParams],
  );

  return {
    doc,
    status,
    syncStatus,
    lastSyncedAt,
    mergeNotice,
    isLoggedIn,
    readOnly,
    publicParams,
    shareUrl,
    rows: doc.rows,
    columns: doc.columns,
    widths: doc.widths ?? {},
    links: doc.links ?? [],
    activity: doc.activity,
    addRow,
    updateRow,
    deleteRow,
    moveRow,
    moveRowTo,
    addColumn,
    renameColumn,
    deleteColumn,
    toggleColumnVisibility,
    setCellValue,
    setColumnWidth,
    setLinks,
    importProjects,
    retrySave,
    reload,
    syncNow: pull,
  };
}
