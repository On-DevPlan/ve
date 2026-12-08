// apps/showcase/src/api/components/github-show/types.ts
//
// 域类型(组件与服务之间的共享契约)。canonical 定义在这里,
// 组件包通过 '@api/components/github-show/types' 引用。
//
// 数据模型 = 一个 GitHub 项目展示数据库(Notion/Feishu 式表格):
//   - 一行 = 一个项目;第一列 = GitHub 仓库链接,随后是亮点 / 启发(开发者自填)
//   - v1.1.0:支持自定义列扩展(columns[]),每行 extra 值存 values[colId];
//     新增可选"线上地址"列(demoUrl)
//   - v1.2.0:列类型收敛为 text(含 http 自动渲染为链接)与 multi-select(多选,
//     值以 JSON 数组字符串存储);旧 link 列迁移为 text
//   - v1.3.0:demoUrl 字段更名为 output("产出"列)—— 文本列,含 http 自动
//     渲染链接,可写说明,可修改可清空;旧数据读取时自动迁移
//   - v1.4.0:自定义列新增 number(数字)类型;每列新增 hiddenInDisplay
//   - v1.5.0(主线的列宽版本):顶层 widths 持久化列宽(5 个内建列用稳定 id)
//   - v1.5.0(多端同步版本,同一时期并行开发):列 updatedAt + 文档 tombstones
//   - v1.6.0:两条线合并 —— widths + tombstones + 列 updatedAt 同时存在;
//     旧 v1.5.0 文档(无论带 widths 还是带 tombstones)读取时都归一化到 1.6.0。
//   - v1.7.0:统计与链接也走 TOML —— doc.activity(每日贡献 / 总贡献 / 总 commits)
//     + doc.links(头部可点击的多个个人主页);不再由组件自动抓 GitHub。
//   - 整个文档序列化成一个 JSON blob,存单个 KV key('github-show')

export type GithubShowColumnType = 'text' | 'multi-select' | 'number';

/**
 * 5 个内建列的稳定 id。设计要点:
 * - 字段名(repoUrl/name/highlights/insights/output)与 GithubShowRow 字段名一致,
 *   这样 future 重命名时所有引用点会一起改,减少"id 失效而代码不报错"的隐患。
 * - 用 `__builtin_` 前缀避免与用户创建的自定义列 id 撞名。
 */
export const BUILTIN_COLUMN_IDS = {
  repoUrl: '__builtin_repoUrl',
  name: '__builtin_name',
  highlights: '__builtin_highlights',
  insights: '__builtin_insights',
  output: '__builtin_output',
} as const;

export type BuiltinColumnId = (typeof BUILTIN_COLUMN_IDS)[keyof typeof BUILTIN_COLUMN_IDS];

export interface GithubShowColumn {
  id: string;
  title: string;
  type: GithubShowColumnType;
  createdAt: number;
  /** v1.6.0:最后一次修改时间(重命名 / 改类型),多端合并按列级 LWW 取舍 */
  updatedAt?: number;
  /** 是否在展示页隐藏(编辑页始终显示);默认 false */
  hiddenInDisplay: boolean;
}

export interface GithubShowRow {
  id: string;
  /** GitHub 仓库链接(第一列),如 https://github.com/owner/repo */
  repoUrl: string;
  /** 项目名,通常从链接自动解析(owner/repo),可手改 */
  name: string;
  /** 亮点:做了什么 / 技术亮点 / 成果 */
  highlights: string;
  /** 启发:做这件事的收获 / 可复用的思路(开发者自填) */
  insights: string;
  /** 产出:成果 / 线上地址 / 演示链接 —— 文本列,含 http 自动渲染链接,可写说明,可清空 */
  output: string;
  /** 自定义列的值:key = GithubShowColumn.id;multi-select 存 JSON 数组字符串 */
  values: Record<string, string>;
  createdAt: number;
  updatedAt: number;
}

/**
 * 删除墓碑:id → 删除时间(ms)。
 * 多端合并时,若墓碑时间不早于对端该条目的 updatedAt,则对端的行/列不再被并入。
 */
export interface GithubShowTombstones {
  rows: Record<string, number>;
  columns: Record<string, number>;
}

/** 头部可点击的外部链接(多个 GitHub 主页 / 个人站点)。 */
export interface GithubShowLink {
  label: string;
  url: string;
}

/**
 * 贡献统计快照(v1.7.0,来自 TOML 导入,组件不再自动抓 GitHub)。
 * daily 是 'YYYY-MM-DD' → 当日贡献数(与 GitHub 主页热力图同口径)。
 */
export interface GithubShowActivity {
  login?: string;
  /** 过去一年总贡献数(commits + PR + issue + review;GitHub 主页口径) */
  totalContributions?: number;
  /** 最近一年由你提交的 commits 总数(由提示词按仓库 contributions.totalCount 求和) */
  totalCommits?: number;
  daily: Record<string, number>;
  /** 数据生成时间(导入时写入),多端合并按它取较新的一份 */
  updatedAt?: number;
}

export function emptyActivity(): GithubShowActivity {
  return { daily: {} };
}

export interface GithubShowDoc {
  meta: {
    /**
     * 1.6.0 = widths + tombstones + 列 updatedAt 的合并形态。
     * 保留 1.5.0 联合类型只为了读取同期的旧文档(两条并行分支都写过 1.5.0)。
     */
    schemaVersion: '1.7.0' | '1.6.0' | '1.5.0';
    createdAt: number;
    updatedAt: number;
    authorEmail: string;
  };
  /** 用户扩展的自定义列(内建列固定,不在此列) */
  columns: GithubShowColumn[];
  rows: GithubShowRow[];
  /**
   * 列宽持久化(像素值)。key = 列稳定 id(BUILTIN_COLUMN_IDS.* 或自定义列 c.id)。
   * 无值时 fallback 到 CSS 默认列宽。1fr 列(亮点/启发)不持久化。
   */
  widths?: Record<string, number>;
  /** 删除墓碑(多端合并用);旧文档读取时补空对象 */
  tombstones?: GithubShowTombstones;
  /** 头部外链(GitHub 主页等);旧文档读取时补空数组 */
  links?: GithubShowLink[];
  /** 贡献统计快照(TOML 导入);旧文档读取时补空对象 */
  activity?: GithubShowActivity;
}

/** 空墓碑 —— 旧文档迁移 / 新文档初始化共用。 */
export function emptyTombstones(): GithubShowTombstones {
  return { rows: {}, columns: {} };
}

/** v1.6.0 旧文档(列宽 + 同步,无 links / activity)。 */
export interface GithubShowDocV160 {
  meta: {
    schemaVersion: '1.6.0';
    createdAt: number;
    updatedAt: number;
    authorEmail: string;
  };
  columns: Array<Omit<GithubShowColumn, 'updatedAt'> & { updatedAt?: number }>;
  rows: GithubShowRow[];
  widths?: Record<string, number>;
  tombstones?: GithubShowTombstones;
}

/** v1.5.0 旧文档(两个并行形态:widths 列宽版 / tombstones 同步版)。 */
export interface GithubShowDocV150 {
  meta: {
    schemaVersion: '1.5.0';
    createdAt: number;
    updatedAt: number;
    authorEmail: string;
  };
  columns: Array<Omit<GithubShowColumn, 'updatedAt'> & { updatedAt?: number }>;
  rows: GithubShowRow[];
  widths?: Record<string, number>;
  tombstones?: GithubShowTombstones;
}

/** v1.4.0 旧文档形状 —— 仅用于迁移读取(无 widths / tombstones)。 */
export interface GithubShowDocV140 {
  meta: {
    schemaVersion: '1.4.0';
    createdAt: number;
    updatedAt: number;
    authorEmail: string;
  };
  columns: Array<Omit<GithubShowColumn, 'updatedAt'>>;
  rows: GithubShowRow[];
}

/** v1.3.0 旧文档形状 —— 仅用于迁移读取(demoUrl 已更名为 output)。 */
export interface GithubShowDocV130 {
  meta: {
    schemaVersion: '1.3.0';
    createdAt: number;
    updatedAt: number;
    authorEmail: string;
  };
  columns: Array<Omit<GithubShowColumn, 'hiddenInDisplay' | 'updatedAt'>>;
  rows: GithubShowRow[];
}

/** v1.2.0 旧文档形状 —— 仅用于迁移读取(demoUrl 字段)。 */
export interface GithubShowDocV120 {
  meta: {
    schemaVersion: '1.2.0';
    createdAt: number;
    updatedAt: number;
    authorEmail: string;
  };
  columns: Array<Omit<GithubShowColumn, 'hiddenInDisplay' | 'updatedAt'>>;
  rows: Array<Omit<GithubShowRow, 'output'> & { demoUrl: string }>;
}

/** v1.1.0 旧文档形状 —— 仅用于迁移读取。 */
export interface GithubShowDocV110 {
  meta: {
    schemaVersion: '1.1.0';
    createdAt: number;
    updatedAt: number;
    authorEmail: string;
  };
  columns: Array<
    Omit<GithubShowColumn, 'hiddenInDisplay' | 'updatedAt' | 'type'> & {
      type: 'text' | 'link';
    }
  >;
  rows: Array<Omit<GithubShowRow, 'output'> & { demoUrl: string }>;
}

/** v1.0.0 旧文档形状 —— 仅用于迁移读取。 */
export interface GithubShowDocV100 {
  meta: {
    schemaVersion: '1.0.0';
    createdAt: number;
    updatedAt: number;
    authorEmail: string;
  };
  rows: Array<Omit<GithubShowRow, 'output' | 'values'>>;
}

/** 把 v1.6.0 升级到 v1.7.0:补 links / activity。 */
export function migrateDocV160(old: GithubShowDocV160): GithubShowDoc {
  return {
    meta: { ...old.meta, schemaVersion: '1.7.0' },
    columns: old.columns.map((c) => ({ ...c, updatedAt: c.updatedAt ?? c.createdAt })),
    rows: old.rows,
    widths: old.widths ?? {},
    tombstones: old.tombstones ?? emptyTombstones(),
    links: [],
    activity: emptyActivity(),
  };
}

/** 把 v1.5.0(两种形态)升级到 v1.7.0。 */
export function migrateDocV150(old: GithubShowDocV150): GithubShowDoc {
  return {
    meta: {
      ...old.meta,
      schemaVersion: '1.7.0',
      updatedAt: old.meta.updatedAt,
    },
    columns: old.columns.map((c) => ({ ...c, updatedAt: c.updatedAt ?? c.createdAt })),
    rows: old.rows,
    widths: old.widths ?? {},
    tombstones: old.tombstones ?? emptyTombstones(),
    links: [],
    activity: emptyActivity(),
  };
}

/** 把 v1.4.0 旧文档升级到 v1.7.0:列补 updatedAt,顶层补 widths / tombstones。 */
export function migrateDocV140(old: GithubShowDocV140): GithubShowDoc {
  return {
    meta: {
      ...old.meta,
      schemaVersion: '1.7.0',
      updatedAt: old.meta.updatedAt,
    },
    columns: old.columns.map((c) => ({ ...c, updatedAt: c.createdAt })),
    rows: old.rows,
    widths: {},
    tombstones: emptyTombstones(),
    links: [],
    activity: emptyActivity(),
  };
}

/** 把 v1.3.0 旧文档升级到 v1.7.0:补 hiddenInDisplay / updatedAt / widths / tombstones。 */
export function migrateDocV130(old: GithubShowDocV130): GithubShowDoc {
  return {
    meta: {
      ...old.meta,
      schemaVersion: '1.7.0',
      updatedAt: old.meta.updatedAt,
    },
    columns: old.columns.map((c) => ({
      ...c,
      updatedAt: c.createdAt,
      hiddenInDisplay: false,
    })),
    rows: old.rows,
    widths: {},
    tombstones: emptyTombstones(),
    links: [],
    activity: emptyActivity(),
  };
}

/** 把 v1.2.0 旧文档升级到 v1.7.0:demoUrl → output + 列补字段。 */
export function migrateDocV120(old: GithubShowDocV120): GithubShowDoc {
  return {
    meta: {
      ...old.meta,
      schemaVersion: '1.7.0',
      updatedAt: old.meta.updatedAt,
    },
    columns: old.columns.map((c) => ({
      ...c,
      updatedAt: c.createdAt,
      hiddenInDisplay: false,
    })),
    rows: old.rows.map(({ demoUrl, ...rest }) => ({ ...rest, output: demoUrl })),
    widths: {},
    tombstones: emptyTombstones(),
    links: [],
    activity: emptyActivity(),
  };
}

/** 把 v1.1.0 旧文档升级到 v1.7.0:link 列收敛为 text + demoUrl 更名为 output。 */
export function migrateDocV110(old: GithubShowDocV110): GithubShowDoc {
  return {
    meta: {
      ...old.meta,
      schemaVersion: '1.7.0',
      updatedAt: old.meta.updatedAt,
    },
    columns: old.columns.map((c) => ({
      ...c,
      type: c.type === 'link' ? 'text' : c.type,
      updatedAt: c.createdAt,
      hiddenInDisplay: false,
    })),
    rows: old.rows.map(({ demoUrl, ...rest }) => ({ ...rest, output: demoUrl })),
    widths: {},
    tombstones: emptyTombstones(),
    links: [],
    activity: emptyActivity(),
  };
}

/** 把 v1.0.0 旧文档升级到 v1.7.0:补 output / values / columns / widths / tombstones。 */
export function migrateDocV100(old: GithubShowDocV100): GithubShowDoc {
  return {
    meta: {
      ...old.meta,
      schemaVersion: '1.7.0',
      updatedAt: old.meta.updatedAt,
    },
    columns: [],
    rows: old.rows.map((r) => ({
      ...r,
      output: '',
      values: {},
    })),
    widths: {},
    tombstones: emptyTombstones(),
    links: [],
    activity: emptyActivity(),
  };
}

/** 空文档 —— KV 缺失 / 首次使用时的兜底。 */
export function emptyDoc(authorEmail = '', now = Date.now()): GithubShowDoc {
  return {
    meta: {
      schemaVersion: '1.7.0',
      createdAt: now,
      updatedAt: now,
      authorEmail,
    },
    columns: [],
    rows: [],
    widths: {},
    tombstones: emptyTombstones(),
    links: [],
    activity: emptyActivity(),
  };
}