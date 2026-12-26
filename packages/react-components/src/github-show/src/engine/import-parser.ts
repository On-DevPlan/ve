// src/engine/import-parser.ts —— github-show TOML 子集导入解析器(零依赖)。
//
// 支持的顶层结构:
//   [profile]       登录名 / 总贡献 / 总 commits(TOML 由 AI 通过 gh 生成)
//   [[activity]]    每日贡献(date + count),用于 GitHub 主页同款热力图
//   [[links]]       头部可点击的外链(label + url,通常 = GitHub 主页)
//   [[projects]]    项目行(原来的仓库清单)
//
// 解析失败 / 缺字段进 errors / warnings,不抛异常。
// 行扫描 + 一次性正则转义的实现方式与 shortcut-library 的 import-parser 同源,
// 但语义完全独立 —— 不要跨包复用。

import { deriveRepoName, normalizeRepoUrl } from '../utils/repo';

/** 内建字段(中文语义字段见 FORMAT_PROMPT;这里只做机器映射) */
const BUILTIN_STRING_FIELDS = ['name', 'highlights', 'insights', 'output'] as const;

export interface GithubShowImportProject {
  repoUrl: string;
  /** TOML 未提供 name 时,解析器从 repo_url 推导 owner/repo */
  name: string;
  highlights: string;
  insights: string;
  output: string;
  /** 已匹配现有列的值:colId → value */
  values: Record<string, string>;
  /** 未匹配列的值:列名 → value(导入时统一建列) */
  pendingValues: Record<string, string>;
  /** 仅解析期元数据(预览时数 fork 仓库),不写入 doc */
  isFork?: boolean;
}

export interface GithubShowImportProfile {
  login?: string;
  totalContributions?: number;
  totalCommits?: number;
}

export interface GithubShowImportLink {
  label: string;
  url: string;
}

export interface GithubShowImportParseResult {
  projects: GithubShowImportProject[];
  /** [profile](可选):总贡献 / 总 commits / 登录名 */
  profile?: GithubShowImportProfile;
  /** [[activity]]:date → count */
  activity: Record<string, number>;
  /** [[links]]:头部外链 */
  links: GithubShowImportLink[];
  errors: string[];
  /** fork 计数、类型强转、忽略的表头等(不阻断导入) */
  warnings: string[];
  /** 文件内待新建的列名(去重,按首次出现顺序) */
  pendingColumnTitles: string[];
}

/** 还原 TOML basic string 转义(单遍正则,与 shortcut-library 同源)。
 *  支持 \\ \" \n \r \t;中文 / 全角标点无需转义。 */
function unescapeBasicString(s: string): string {
  return s.replace(/\\(["\\nrt])/g, (_match, ch: string) => {
    switch (ch) {
      case 'n': return '\n';
      case 'r': return '\r';
      case 't': return '\t';
      default: return ch; // '"' 和 '\' 还原为自身
    }
  });
}

/** 解析布尔值:true/false/yes/no/on/off/1/0(别名容忍,非规范值 warning)。 */
function parseBoolLoose(raw: string): boolean | null {
  const v = raw.trim().toLowerCase();
  if (v === 'true' || v === 'yes' || v === 'on' || v === '1') return true;
  if (v === 'false' || v === 'no' || v === 'off' || v === '0') return false;
  return null;
}

/** 切出一行的 key 和值原文;格式非法返回 null。 */
function splitLine(line: string): { key: string; rawValue: string } | null {
  const eqIdx = line.indexOf('=');
  if (eqIdx <= 0) return null;
  return {
    key: line.slice(0, eqIdx).trim(),
    rawValue: line.slice(eqIdx + 1).trim(),
  };
}

/** 从值原文提取字符串值:双引号串取「首个引号到末个引号之间」(允许行内 # 注释);
 *  裸值原样返回(交给字段级校验)。 */
function extractValue(rawValue: string): { value: string; quoted: boolean } {
  if (rawValue.startsWith('"')) {
    const last = rawValue.lastIndexOf('"');
    if (last > 0) {
      return { value: unescapeBasicString(rawValue.slice(1, last)), quoted: true };
    }
  }
  return { value: rawValue, quoted: false };
}

/** 数字字段:引号 / 裸数字都接受;非法返回 null。 */
function parseNumber(raw: string, quoted: boolean): number | null {
  const text = quoted ? raw.trim() : raw.trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/** 'YYYY-MM-DD' 且是真实日期。 */
function isValidDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

type Section = 'projects' | 'profile' | 'activity' | 'links' | 'ignored';

interface ProjectDraft {
  repoUrl: string;
  name: string;
  highlights: string;
  insights: string;
  output: string;
  isFork?: boolean;
  unknown: Array<{ key: string; value: string }>;
}

/**
 * 解析 TOML 导入文本。
 * - [[projects]]:repo_url 必填,缺失整条跳过;未知 key 按现有列匹配 / 待建列
 * - [profile]:login / total_contributions / total_commits
 * - [[activity]]:date(YYYY-MM-DD)+ count(非负整数)
 * - [[links]]:label + url(http/https)
 * - 其它表头忽略并 warning
 */
export function parseImportToml(
  toml: string,
  existingColumns: Array<{ id: string; title: string }>,
): GithubShowImportParseResult {
  const projects: GithubShowImportProject[] = [];
  const activity: Record<string, number> = {};
  const links: GithubShowImportLink[] = [];
  const profile: GithubShowImportProfile = {};
  const errors: string[] = [];
  const warnings: string[] = [];
  const pendingColumnTitles: string[] = [];
  const seenUrls = new Set<string>();
  const seenLinkUrls = new Set<string>();
  const columnsByTitle = new Map(existingColumns.map((c) => [c.title, c.id]));

  let section: Section = 'ignored';
  let project: ProjectDraft | null = null;
  let activityDraft: { date: string; count: number | null } | null = null;
  let linkDraft: { label: string; url: string } | null = null;

  function finalizeProject() {
    if (!project) return;
    const draft = project;
    project = null;
    if (!draft.repoUrl.trim()) {
      errors.push('一条项目缺少 repo_url 字段,已跳过');
      return;
    }
    const url = normalizeRepoUrl(draft.repoUrl);
    if (seenUrls.has(url)) {
      warnings.push(`重复的仓库链接已跳过: ${url}`);
      return;
    }
    seenUrls.add(url);
    const values: Record<string, string> = {};
    const pendingValues: Record<string, string> = {};
    for (const { key, value } of draft.unknown) {
      const colId = columnsByTitle.get(key);
      if (colId) values[colId] = value;
      else {
        pendingValues[key] = value;
        if (!pendingColumnTitles.includes(key)) pendingColumnTitles.push(key);
      }
    }
    projects.push({
      repoUrl: url,
      name: draft.name.trim() || deriveRepoName(url),
      highlights: draft.highlights,
      insights: draft.insights,
      output: draft.output,
      values,
      pendingValues,
      ...(draft.isFork !== undefined ? { isFork: draft.isFork } : {}),
    });
  }

  function finalizeActivity() {
    if (!activityDraft) return;
    const { date, count } = activityDraft;
    activityDraft = null;
    if (!isValidDateKey(date)) {
      warnings.push(`activity 的日期 "${date}" 不是合法 YYYY-MM-DD,已忽略`);
      return;
    }
    if (count === null || count < 0) {
      warnings.push(`activity ${date} 的 count 不是非负数字,已忽略`);
      return;
    }
    if (activity[date] !== undefined) warnings.push(`activity 重复日期 ${date},保留后一条`);
    activity[date] = Math.round(count);
  }

  function finalizeLink() {
    if (!linkDraft) return;
    const { label, url } = linkDraft;
    linkDraft = null;
    const trimmed = url.trim();
    if (!/^https?:\/\//i.test(trimmed)) {
      warnings.push(`链接 "${url}" 不是 http(s) 地址,已忽略`);
      return;
    }
    if (seenLinkUrls.has(trimmed)) {
      warnings.push(`重复的链接已跳过: ${trimmed}`);
      return;
    }
    seenLinkUrls.add(trimmed);
    links.push({ label: label.trim() || trimmed, url: trimmed });
  }

  function closeSection() {
    finalizeProject();
    finalizeActivity();
    finalizeLink();
  }

  const lines = toml.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line === '' || line.startsWith('#')) continue;

    const tableMatch = /^\[\[?([^[\]]+)\]\]?$/.exec(line);
    if (tableMatch) {
      closeSection();
      const name = tableMatch[1].trim();
      if (name === 'projects') {
        section = 'projects';
        project = { repoUrl: '', name: '', highlights: '', insights: '', output: '', unknown: [] };
      } else if (name === 'profile') {
        section = 'profile';
      } else if (name === 'activity') {
        section = 'activity';
        activityDraft = { date: '', count: null };
      } else if (name === 'links') {
        section = 'links';
        linkDraft = { label: '', url: '' };
      } else {
        section = 'ignored';
        warnings.push(`第 ${i + 1} 行: 忽略未识别的表头 "${line}"(支持 [profile] / [[activity]] / [[links]] / [[projects]])`);
      }
      continue;
    }

    const parts = splitLine(line);
    if (!parts) {
      errors.push(`第 ${i + 1} 行: 无法解析 "${lines[i].trim()}"`);
      continue;
    }
    const { key, rawValue } = parts;
    const { value, quoted } = extractValue(rawValue);

    if (section === 'ignored') continue;

    if (section === 'profile') {
      if (key === 'login') {
        profile.login = value.trim();
      } else if (key === 'total_contributions' || key === 'total_commits') {
        const n = parseNumber(value, quoted);
        if (n === null || n < 0) warnings.push(`第 ${i + 1} 行: ${key} 不是非负数字,已忽略`);
        else profile[key === 'total_contributions' ? 'totalContributions' : 'totalCommits'] = Math.round(n);
      } else {
        warnings.push(`第 ${i + 1} 行: [profile] 未知字段 "${key}",已忽略`);
      }
      continue;
    }

    if (section === 'activity') {
      if (!activityDraft) activityDraft = { date: '', count: null };
      if (key === 'date') activityDraft.date = value.trim();
      else if (key === 'count') activityDraft.count = parseNumber(value, quoted);
      else warnings.push(`第 ${i + 1} 行: [[activity]] 未知字段 "${key}",已忽略`);
      continue;
    }

    if (section === 'links') {
      if (!linkDraft) linkDraft = { label: '', url: '' };
      if (key === 'url') linkDraft.url = value.trim();
      else if (key === 'label') linkDraft.label = value;
      else warnings.push(`第 ${i + 1} 行: [[links]] 未知字段 "${key}",已忽略`);
      continue;
    }

    // section === 'projects'
    if (!project) {
      errors.push(`第 ${i + 1} 行: 字段 "${key}" 不在任何 [[projects]] 表内`);
      continue;
    }
    if (key === 'repo_url') {
      if (quoted) project.repoUrl = value;
      else errors.push(`第 ${i + 1} 行: repo_url 必须是双引号字符串`);
    } else if (key === 'is_fork') {
      const b = parseBoolLoose(quoted ? value : rawValue);
      if (b === null) warnings.push(`第 ${i + 1} 行: is_fork 的值 "${rawValue}" 不是布尔,已忽略`);
      else project.isFork = b;
    } else if ((BUILTIN_STRING_FIELDS as readonly string[]).includes(key)) {
      if (quoted) project[key as (typeof BUILTIN_STRING_FIELDS)[number]] = value;
      else {
        project[key as (typeof BUILTIN_STRING_FIELDS)[number]] = rawValue;
        warnings.push(`第 ${i + 1} 行: ${key} 的值未加引号,已按文本处理`);
      }
    } else if (key === 'pushed_at') {
      // 解析期忽略(仅提示词输出用)
    } else {
      if (!quoted) warnings.push(`第 ${i + 1} 行: ${key} 的值未加引号,已按文本处理`);
      project.unknown.push({ key, value: quoted ? value : rawValue });
    }
  }
  closeSection();

  return {
    projects,
    profile: Object.keys(profile).length > 0 ? profile : undefined,
    activity,
    links,
    errors,
    warnings,
    pendingColumnTitles,
  };
}