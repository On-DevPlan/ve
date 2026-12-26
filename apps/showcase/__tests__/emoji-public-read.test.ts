// emoji-public-read.test.ts —— 「表情包未接入 ve 表情包系统」根因回归（#158）。
//
// 根因：表情索引按契约写 `visibility='public'`（fr 客户端匿名读 /kv/public/*），
// 但管理后台「表情包」tab 此前只走 RBAC 鉴权读（GET /kv/:key，需 Bearer + 组内
// read+）。未登录 / 无组内读权限时该读 401 → 面板显示「共 0 个表情 / 还没有表情」，
// scope 计数全是「…」，于是被判定成「表情包未接入」。
//
// 修复后：未登录或 RBAC 读失败时落到匿名公开读，只读可见已接入的表情；
// 写操作仍由 myRole（canEdit）把门。

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';

const kvGet = vi.hoisted(() => vi.fn());
const kvGetPublic = vi.hoisted(() => vi.fn());
const kvSet = vi.hoisted(() => vi.fn());
const fileUpload = vi.hoisted(() => vi.fn());
const fileDelete = vi.hoisted(() => vi.fn());
const authState = vi.hoisted(() => ({ token: null as string | null }));

const { ApiError } = vi.hoisted(() => {
  class ApiError extends Error {
    constructor(
      public code: number,
      message: string,
    ) {
      super(message);
    }
  }
  return { ApiError };
});

vi.mock('@api/services', () => ({
  ApiError,
  kvV1Service: { get: kvGet, getPublic: kvGetPublic, set: kvSet },
  fileV1Service: { upload: fileUpload, delete: fileDelete },
}));

vi.mock('@api/http/auth-store', () => ({ jwtAuth: { state: authState } }));

vi.mock('@api/tools/file-url', () => ({ resolveFileUrl: (p: string) => p }));

import EmojiListView from '../../../packages/vue-components/src/game-skin-admin/src/views/EmojiListView.vue';

/** KV 里 draw-guess-lua 的 12 个表情 id（与线上一致）。 */
const DG_IDS = [
  'douzi-angry', 'douzi-cool', 'douzi-cry', 'douzi-fight', 'douzi-hello', 'douzi-hmm',
  'douzi-laugh', 'douzi-shock', 'douzi-shy', 'douzi-sleep', 'douzi-sweat', 'douzi-xmas',
];

function indexValue(ids: string[]): string {
  return JSON.stringify(
    ids.map((id, i) => ({
      id,
      displayName: id,
      file: {
        fileId: `f${String(i).padStart(31, '0')}`,
        fileName: `${id}.png`,
        sizeBytes: 1490,
        contentType: 'image/png',
      },
      version: 5,
    })),
  );
}

/** 匿名公开读：draw-guess-lua 12 个 / common 2 个 / 其余 scope 尚未初始化。 */
function publicDispatch({ key }: { key: string }) {
  if (key === 'emoji_draw-guess-lua:index') {
    return { value: indexValue(DG_IDS), visibility: 'public' };
  }
  if (key === 'emoji_common:index') {
    return { value: indexValue(['happy', 'island_02']), visibility: 'public' };
  }
  throw new ApiError(50, 'key not found');
}

/** RBAC 读：全 key 可读，角色 admin。 */
function rbacDispatch({ key }: { key: string }) {
  return { value: publicDispatch({ key }).value, myRole: 'admin' };
}

function scopeCount(wrapper: VueWrapper, scope: string): string {
  const item = wrapper
    .findAll('.csa-scope__item')
    .find((el) => el.find('.csa-scope__id').text() === scope);
  expect(item, `scope ${scope} 应出现在切换器里`).toBeTruthy();
  return item!.find('.csa-scope__count').text();
}

async function mountPanel(scope = 'draw-guess-lua'): Promise<VueWrapper> {
  const wrapper = mount(EmojiListView, { props: { scope }, attachTo: document.body });
  await flushPromises();
  return wrapper;
}

describe('EmojiListView 未登录也读得到 public 表情索引（#158）', () => {
  beforeEach(() => {
    kvGet.mockReset();
    kvGetPublic.mockReset();
    kvSet.mockReset();
    fileUpload.mockReset();
    fileDelete.mockReset();
    authState.token = null;
    kvGetPublic.mockImplementation(publicDispatch);
    // 未登录时若还去打 RBAC 读，就是回归：必须 401 且不能影响展示。
    kvGet.mockRejectedValue(new ApiError(401, 'unauthorized'));
  });

  it('未登录：走匿名公开读，draw-guess-lua 渲染 12 个表情且只读', async () => {
    const wrapper = await mountPanel();

    expect(kvGet).not.toHaveBeenCalled();
    expect(kvGetPublic).toHaveBeenCalledWith({ key: 'emoji_draw-guess-lua:index', groupId: 190 });

    expect(wrapper.findAll('.csa-emoji-tile')).toHaveLength(12);
    expect(wrapper.text()).toContain('共 12 个表情');
    expect(wrapper.text()).not.toContain('还没有表情');

    expect(scopeCount(wrapper, 'draw-guess-lua')).toBe('12');
    expect(scopeCount(wrapper, 'common')).toBe('2');
    expect(scopeCount(wrapper, 'chess')).toBe('0');

    // 只读：无「上传表情」按钮，无删除/排序按钮
    expect(wrapper.findAll('button').some((b) => b.text() === '上传表情')).toBe(false);
    expect(wrapper.find('.csa-emoji-tile__actions').exists()).toBe(false);

    wrapper.unmount();
  });

  it('已登录但 RBAC 读 401（无组内读权限）：落到公开读，仍然只读', async () => {
    authState.token = 'tok';
    const wrapper = await mountPanel();

    expect(kvGet).toHaveBeenCalledWith({ key: 'emoji_draw-guess-lua:index', groupId: 190 });
    expect(wrapper.findAll('.csa-emoji-tile')).toHaveLength(12);
    expect(scopeCount(wrapper, 'draw-guess-lua')).toBe('12');
    expect(wrapper.findAll('button').some((b) => b.text() === '上传表情')).toBe(false);

    wrapper.unmount();
  });

  it('已登录且 RBAC 读成功：优先用 RBAC 结果（带 myRole），可编辑', async () => {
    authState.token = 'tok';
    kvGet.mockImplementation(rbacDispatch);
    const wrapper = await mountPanel();

    expect(kvGet).toHaveBeenCalledWith({ key: 'emoji_draw-guess-lua:index', groupId: 190 });
    // 当前 scope 走 RBAC 读；只有 RBAC 报缺失的 scope（chess / gomoku）才落到公开读。
    expect(kvGetPublic.mock.calls.map(([args]) => args.key)).not.toContain(
      'emoji_draw-guess-lua:index',
    );
    expect(wrapper.findAll('.csa-emoji-tile')).toHaveLength(12);
    expect(scopeCount(wrapper, 'draw-guess-lua')).toBe('12');
    expect(wrapper.findAll('button').some((b) => b.text() === '上传表情')).toBe(true);

    wrapper.unmount();
  });

  it('索引确实不存在（公开读也 50）：空态 + 计数 0，无错误徽标', async () => {
    kvGetPublic.mockRejectedValue(new ApiError(50, 'key not found'));
    const wrapper = await mountPanel();

    expect(wrapper.text()).toContain('还没有表情');
    expect(scopeCount(wrapper, 'draw-guess-lua')).toBe('0');
    expect(wrapper.find('.csa-badge--danger').exists()).toBe(false);

    wrapper.unmount();
  });
});
