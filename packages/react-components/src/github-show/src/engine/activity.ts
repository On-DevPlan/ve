// src/engine/activity.ts —— 贡献热力图的纯函数(无 IO / 无 GitHub 请求)。
//
// 数据来源改为 TOML 导入(doc.activity.daily),不再由组件自动抓 GitHub。
// 这里的职责只有:日期运算、53 周 × 7 天网格、连续天数、年度汇总。

export interface HeatCell {
  date: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
}

/** 一列 = 一周,7 格(周日起);null = 未来/超出范围的占位 */
export type HeatWeek = Array<HeatCell | null>;

export interface ActivitySummary {
  /** 窗口内每日计数之和 */
  total: number;
  /** 有贡献的天数 */
  activeDays: number;
  /** 当前连续天数(今天没贡献则从昨天起算,与 GitHub 一致) */
  currentStreak: number;
  /** 窗口内最长连续段 */
  longestStreak: number;
  /** 单日最大计数 */
  maxDay: number;
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function dateKey(y: number, m: number, d: number): string {
  return `${y}-${pad(m + 1)}-${pad(d)}`;
}

/** 组件本地今天 'YYYY-MM-DD'(与 GitHub 主页的本地时区观感一致)。 */
export function todayKey(now = new Date()): string {
  return dateKey(now.getFullYear(), now.getMonth(), now.getDate());
}

/** 'YYYY-MM-DD' ±n 天。 */
export function shiftDay(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dateKey(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
}

function isNextDay(prev: string, next: string): boolean {
  return shiftDay(prev, 1) === next;
}

/** 只保留合法的 'YYYY-MM-DD' 日期键;其余键忽略。 */
export function sanitizeDaily(raw: Record<string, number> | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [date, count] of Object.entries(raw ?? {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const [y, m, d] = date.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) continue;
    if (!Number.isFinite(count) || count <= 0) continue;
    out[date] = Math.round(count);
  }
  return out;
}

/**
 * 连续贡献天数。dates 是去重升序的 'YYYY-MM-DD'。
 * currentStreak:从 today 往前数(今天没提交则从昨天起算,与 GitHub 一致);
 * longestStreak:窗口内最长连续段。
 */
export function computeStreaks(
  dates: string[],
  today: string,
): { currentStreak: number; longestStreak: number } {
  const set = new Set(dates);
  const sorted = [...set].sort();
  let longest = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of sorted) {
    run = prev !== null && isNextDay(prev, d) ? run + 1 : 1;
    if (run > longest) longest = run;
    prev = d;
  }
  let cur = 0;
  let anchor = today;
  if (!set.has(anchor)) anchor = shiftDay(anchor, -1);
  while (set.has(anchor)) {
    cur += 1;
    anchor = shiftDay(anchor, -1);
  }
  return { currentStreak: cur, longestStreak: longest };
}

/**
 * 53 周 × 7 天网格,末周对齐 today(GitHub 主页布局:列=周,行=周日..周六)。
 * level 分档:0 → 0;非零按相对最大值的四分位 → 1..4。
 */
export function buildHeatmapWeeks(days: Record<string, number>, today: string): HeatWeek[] {
  const max = Object.values(days).reduce((a, b) => Math.max(a, b), 0);
  const levelOf = (c: number): 0 | 1 | 2 | 3 | 4 => {
    if (c <= 0) return 0;
    if (max <= 0) return 1;
    const q = c / max;
    return q > 0.75 ? 4 : q > 0.5 ? 3 : q > 0.25 ? 2 : 1;
  };
  const [ty, tm, td] = today.split('-').map(Number);
  const todayDow = new Date(Date.UTC(ty, tm - 1, td)).getUTCDay();
  const start = shiftDay(today, -(7 * 52 + todayDow));
  const weeks: HeatWeek[] = [];
  let cursor = start;
  for (let w = 0; w < 53; w += 1) {
    const week: HeatWeek = [];
    for (let dow = 0; dow < 7; dow += 1) {
      if (cursor > today) week.push(null);
      else {
        const count = days[cursor] ?? 0;
        week.push({ date: cursor, count, level: levelOf(count) });
      }
      cursor = shiftDay(cursor, 1);
    }
    weeks.push(week);
  }
  return weeks;
}

/** 每列(周)顶部的月份标签:该周首格所在月,与上一列同月则留空。 */
export function monthLabels(weeks: HeatWeek[]): string[] {
  const names = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];
  const out: string[] = [];
  let prevMonth = -1;
  for (const week of weeks) {
    const first = week.find((c) => c !== null);
    if (!first) {
      out.push('');
      continue;
    }
    const m = Number(first.date.slice(5, 7)) - 1;
    out.push(m !== prevMonth ? names[m] : '');
    prevMonth = m;
  }
  return out;
}

/** 年度汇总(总数 / 活跃天数 / 连续天数 / 单日峰值)。 */
export function summarizeActivity(
  days: Record<string, number>,
  today: string,
): ActivitySummary {
  const dates = Object.keys(days).sort();
  const total = dates.reduce((sum, d) => sum + (days[d] ?? 0), 0);
  const maxDay = dates.reduce((m, d) => Math.max(m, days[d] ?? 0), 0);
  const { currentStreak, longestStreak } = computeStreaks(dates, today);
  return { total, activeDays: dates.length, currentStreak, longestStreak, maxDay };
}