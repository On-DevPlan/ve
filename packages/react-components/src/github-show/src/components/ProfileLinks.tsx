// src/components/ProfileLinks.tsx —— 头部可点击的个人主页外链(多个,可编辑)。
//
// 来源:TOML 的 [[links]](AI 通过 gh 生成)或用户手动编辑;存 doc.links,
// 随多端同步保存。展示给面试官时是普通链接,公开分享模式只读。

import { useState } from 'react';
import type { GithubShowLink } from '@api/components/github-show/types';
import { toHref } from '../utils/repo';
import { useDialogA11y } from '../hooks/useDialogA11y';

interface ProfileLinksProps {
  links: GithubShowLink[];
  readOnly: boolean;
  onSave: (links: GithubShowLink[]) => void;
}

export default function ProfileLinks({ links, readOnly, onSave }: ProfileLinksProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<GithubShowLink[]>([]);

  function openEditor() {
    setDraft(links.length > 0 ? links.map((l) => ({ ...l })) : [{ label: '', url: '' }]);
    setOpen(true);
  }

  const close = () => setOpen(false);
  const dialogRef = useDialogA11y<HTMLDivElement>(close);

  /** 允许用户省略协议:github.com/me → https://github.com/me。 */
  function normalizeUrl(raw: string): string {
    const t = raw.trim();
    if (!t) return '';
    if (/^https?:\/\//i.test(t)) return t;
    if (/^[\w.-]+\.[a-z]{2,}/i.test(t)) return `https://${t}`;
    return '';
  }

  function save() {
    const cleaned = draft
      .map((l) => ({ label: l.label.trim(), url: normalizeUrl(l.url) }))
      .filter((l) => toHref(l.url) !== '')
      .map((l) => ({ label: l.label || l.url, url: l.url }));
    onSave(cleaned);
    setOpen(false);
  }

  return (
    <span className="sl-gh-links">
      {links.map((l) => (
        <a
          key={l.url}
          className="sl-gh-linkchip"
          href={toHref(l.url) || l.url}
          target="_blank"
          rel="noreferrer"
          title={l.url}
        >
          {l.label || l.url}
        </a>
      ))}
      {!readOnly && (
        <button
          type="button"
          className="sl-gh-linkedit"
          onClick={openEditor}
          title="添加 / 编辑头部主页链接(最多可加多个 GitHub 主页)"
        >
          {links.length > 0 ? '编辑主页' : '+ 主页'}
        </button>
      )}

      {open && !readOnly && (
        <div
          className="sl-gh-modal__backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <div
            ref={dialogRef}
            className="sl-gh-modal"
            role="dialog"
            aria-modal="true"
            aria-label="编辑主页链接"
            tabIndex={-1}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="sl-gh-modal__head">
              <h3 className="sl-gh-modal__title">主页链接</h3>
              <button type="button" className="sl-gh-modal__close" aria-label="关闭" onClick={close}>
                ×
              </button>
            </div>
            <p className="sl-gh-modal__hint">
              放在顶栏、任何人可点击跳转;可以加多个 GitHub 主页 / 个人站点。
            </p>

            <div className="sl-gh-linkrows">
              {draft.map((row, i) => (
                <div className="sl-gh-linkrow" key={i}>
                  <input
                    className="sl-gh-input sl-gh-linkrow__label"
                    value={row.label}
                    placeholder="名称(如 GitHub)"
                    aria-label={`链接 ${i + 1} 名称`}
                    onChange={(e) => {
                      const next = draft.slice();
                      next[i] = { ...next[i], label: e.target.value };
                      setDraft(next);
                    }}
                  />
                  <input
                    className="sl-gh-input"
                    value={row.url}
                    placeholder="https://github.com/your-name"
                    aria-label={`链接 ${i + 1} 地址`}
                    onChange={(e) => {
                      const next = draft.slice();
                      next[i] = { ...next[i], url: e.target.value };
                      setDraft(next);
                    }}
                  />
                  <button
                    type="button"
                    className="sl-gh-colmgr__del"
                    aria-label={`删除链接 ${i + 1}`}
                    onClick={() => setDraft(draft.filter((_, idx) => idx !== i))}
                  >
                    ×
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="sl-gh-btn sl-gh-btn--ghost"
                onClick={() => setDraft([...draft, { label: '', url: '' }])}
              >
                + 添加链接
              </button>
            </div>

            <div className="sl-gh-import__actions">
              <button type="button" className="sl-gh-btn sl-gh-btn--ghost" onClick={close}>
                取消
              </button>
              <button type="button" className="sl-gh-btn sl-gh-btn--primary" onClick={save}>
                保存
              </button>
            </div>
          </div>
        </div>
      )}
    </span>
  );
}