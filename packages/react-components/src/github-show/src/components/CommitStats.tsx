// src/components/CommitStats.tsx —— 贡献热力图(TOML 导入版,v1.7.0)。
//
// 数据不再由组件自动抓 GitHub,也不再有 token / KV 快照 / 续期:
//   - doc.activity.daily 由「复制 gh 提示词 -> AI 调 gh 生成 TOML -> 粘贴导入」
//     一次性写入;
//   - 组件只负责把这份快照渲染成 GitHub 主页同款的 53 周 × 7 天热力图;
//   - 面试官看到的是用户全部仓库合并后的贡献,不再受匿名 API 限流影响。
//
// 版式沿用 v1.6.44:
//   - 'full'  —— 整行大热力图(「图表」tab 底部)
//   - 'split' —— 左卡片热力图 + 右卡片文字统计(「表格」tab 顶部)

import { useMemo } from 'react';
import type { GithubShowDoc } from '@api/components/github-show/types';
import {
  buildHeatmapWeeks,
  monthLabels,
  summarizeActivity,
  todayKey,
} from '../engine/activity';

interface CommitStatsProps {
  doc: GithubShowDoc;
  variant?: 'full' | 'split';
}

export default function CommitStats({ doc, variant = 'full' }: CommitStatsProps) {
  const split = variant === 'split';
  const activity = doc.activity;
  const daily = useMemo(() => activity?.daily ?? {}, [activity]);
  const today = todayKey();
  const hasData = Object.keys(daily).length > 0;

  const summary = useMemo(() => summarizeActivity(daily, today), [daily, today]);
  const weeks = useMemo(() => buildHeatmapWeeks(daily, today), [daily, today]);
  const months = useMemo(() => monthLabels(weeks), [weeks]);
  const totalContributions = activity?.totalContributions ?? summary.total;
  const totalCommits = activity?.totalCommits;

  return (
    <div className={`sl-gh-gstat${split ? ' is-split' : ''}`}>
      <div className="sl-gh-gstat__heatcard">
        <div className="sl-gh-gstat__head">
          <span className="sl-gh-gstat__title">
            {split ? (
              '贡献热力图'
            ) : hasData ? (
              <>
                过去一年 <b>{totalContributions}</b> 次贡献
                {totalCommits !== undefined ? (
                  <span className="sl-gh-gstat__cover">（总 {totalCommits} commits）</span>
                ) : null}
                {activity?.login ? <span className="sl-gh-gstat__cover">@{activity.login}</span> : null}
              </>
            ) : (
              '贡献热力图'
            )}
          </span>
          {!split && hasData ? <span className="sl-gh-gstat__asof">TOML 导入</span> : null}
        </div>

        <div
          className="sl-gh-heat"
          role="img"
          aria-label={hasData ? 'GitHub 贡献热力图' : '贡献热力图(尚无数据)'}
        >
          <div className="sl-gh-heat__months" aria-hidden="true">
            {months.map((m, i) => (
              <span key={i}>{m}</span>
            ))}
          </div>
          <div className="sl-gh-heat__weekdays" aria-hidden="true">
            <span style={{ gridRow: '2' }}>一</span>
            <span style={{ gridRow: '4' }}>三</span>
            <span style={{ gridRow: '6' }}>五</span>
          </div>
          <div className="sl-gh-heat__grid" aria-hidden={hasData ? undefined : true}>
            {weeks.map((week, wi) =>
              week.map((cell, di) => {
                if (!cell) {
                  return (
                    <span
                      key={`${wi}-${di}`}
                      className="sl-gh-heat__cell is-empty"
                      style={{ gridColumn: wi + 1, gridRow: di + 1 }}
                    />
                  );
                }
                return (
                  <span
                    key={`${wi}-${di}`}
                    className={`sl-gh-heat__cell is-l${cell.level}`}
                    style={{ gridColumn: wi + 1, gridRow: di + 1 }}
                    title={`${cell.date} · ${cell.count} 次贡献`}
                  />
                );
              }),
            )}
          </div>
        </div>
      </div>

      {split ? (
        <div className="sl-gh-gstat__textcard">
          <div className="sl-gh-gstat__texttitle">贡献统计</div>
          {hasData ? (
            <dl className="sl-gh-gstat__facts">
              <div className="sl-gh-gstat__fact">
                <dt>过去一年贡献</dt>
                <dd>
                  <b>{totalContributions}</b>
                  <i>次</i>
                </dd>
              </div>
              <div className="sl-gh-gstat__fact">
                <dt>总 commits</dt>
                <dd>
                  {totalCommits !== undefined ? (
                    <>
                      <b>{totalCommits}</b>
                      <i>次</i>
                    </>
                  ) : (
                    <i>—</i>
                  )}
                </dd>
              </div>
              <div className="sl-gh-gstat__fact">
                <dt>当前连续</dt>
                <dd>
                  <b>{summary.currentStreak}</b>
                  <i>天</i>
                </dd>
              </div>
              <div className="sl-gh-gstat__fact">
                <dt>最长连续</dt>
                <dd>
                  <b>{summary.longestStreak}</b>
                  <i>天</i>
                </dd>
              </div>
              <div className="sl-gh-gstat__fact">
                <dt>活跃天数</dt>
                <dd>
                  <b>{summary.activeDays}</b>
                  <i>天</i>
                </dd>
              </div>
            </dl>
          ) : (
            <p className="sl-gh-gstat__status">
              还没有贡献数据。复制「gh 提示词」让 AI 调 gh 生成 TOML,粘贴导入后即可显示热力图。
            </p>
          )}
        </div>
      ) : null}

      {!hasData ? (
        <div className="sl-gh-gstat__note">
          复制「gh 提示词」让 AI 调 gh 采集自己的全部仓库与每日贡献,生成 TOML 后粘贴导入。
        </div>
      ) : null}
    </div>
  );
}