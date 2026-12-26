// __tests__/github-show-activity.test.ts —— 贡献热力图纯函数(TOML 数据源)。
import { describe, it, expect } from 'vitest';
import {
  buildHeatmapWeeks,
  computeStreaks,
  monthLabels,
  sanitizeDaily,
  shiftDay,
  summarizeActivity,
} from '../src/github-show/src/engine/activity';

describe('activity helpers', () => {
  it('shiftDay crosses month / year boundaries', () => {
    expect(shiftDay('2026-01-01', -1)).toBe('2025-12-31');
    expect(shiftDay('2026-02-28', 1)).toBe('2026-03-01');
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('sanitizeDaily drops invalid dates / non-positive counts', () => {
    const out = sanitizeDaily({
      '2026-12-07': 3,
      '2026-02-30': 2,
      'bad': 1,
      '2026-12-01': 0,
      '2026-12-02': -2,
    });
    expect(out).toEqual({ '2026-12-07': 3 });
  });

  it('builds 53 weeks ending today (Sunday-first rows)', () => {
    const weeks = buildHeatmapWeeks({ '2026-12-07': 4 }, '2026-12-07');
    expect(weeks).toHaveLength(53);
    expect(weeks[52]).toHaveLength(7);
    // 最后一列的最后一格(周六为今天时)或含今天的格子为 2026-12-07
    const last = weeks[52].filter((c) => c !== null).at(-1);
    expect(last?.date).toBe('2026-12-07');
    expect(last?.count).toBe(4);
    expect(last?.level).toBe(4);
  });

  it('monthLabels marks month changes only', () => {
    const weeks = buildHeatmapWeeks({}, '2026-12-07');
    const labels = monthLabels(weeks);
    expect(labels).toHaveLength(53);
    expect(labels.filter(Boolean).length).toBeGreaterThanOrEqual(12);
  });

  it('computeStreaks: current allows today missing (GitHub rule)', () => {
    expect(computeStreaks(['2026-12-07'], '2026-12-07').currentStreak).toBe(1);
    expect(computeStreaks(['2026-12-06'], '2026-12-07').currentStreak).toBe(1);
    expect(computeStreaks(['2026-12-04', '2026-12-05'], '2026-12-07').currentStreak).toBe(0);
    expect(computeStreaks(['2026-12-05', '2026-12-06', '2026-12-07'], '2026-12-07').currentStreak).toBe(3);
    expect(computeStreaks(['2026-12-01', '2026-12-02', '2026-12-05'], '2026-12-07').longestStreak).toBe(2);
  });

  it('summarizeActivity returns totals / active days / streaks / peak', () => {
    const summary = summarizeActivity(
      { '2026-12-06': 2, '2026-12-07': 5, '2026-12-05': 1 },
      '2026-12-07',
    );
    expect(summary.total).toBe(8);
    expect(summary.activeDays).toBe(3);
    expect(summary.currentStreak).toBe(3);
    expect(summary.longestStreak).toBe(3);
    expect(summary.maxDay).toBe(5);
  });
});
