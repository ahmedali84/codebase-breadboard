export const CODE_PREVIEW_STYLES = `
:root {
  --bbp-bg: #ffffff;
  --bbp-bg-elevated: #f8fafc;
  --bbp-bg-hover: rgba(15, 23, 42, 0.06);
  --bbp-border: #e2e8f0;
  --bbp-border-strong: #cbd5e1;
  --bbp-text: #0f172a;
  --bbp-text-muted: #475569;
  --bbp-text-subtle: #64748b;
  --bbp-accent: #2563eb;
  --bbp-accent-soft: rgba(37, 99, 235, 0.12);
  --bbp-add-bg: rgba(16, 185, 129, 0.12);
  --bbp-add-gutter: rgba(16, 185, 129, 0.18);
  --bbp-add-fg: #047857;
  --bbp-del-bg: rgba(239, 68, 68, 0.11);
  --bbp-del-gutter: rgba(239, 68, 68, 0.17);
  --bbp-del-fg: #b91c1c;
  --bbp-hunk-bg: rgba(37, 99, 235, 0.07);
  --bbp-hunk-fg: #1d4ed8;
}

[data-theme="dark"] {
  --bbp-bg: #0f141c;
  --bbp-bg-elevated: #161d27;
  --bbp-bg-hover: rgba(255, 255, 255, 0.08);
  --bbp-border: #2a3547;
  --bbp-border-strong: #3a4860;
  --bbp-text: #e2e8f0;
  --bbp-text-muted: #94a3b8;
  --bbp-text-subtle: #64748b;
  --bbp-accent: #3b82f6;
  --bbp-accent-soft: rgba(59, 130, 246, 0.18);
  --bbp-add-bg: rgba(16, 185, 129, 0.14);
  --bbp-add-gutter: rgba(16, 185, 129, 0.22);
  --bbp-add-fg: #34d399;
  --bbp-del-bg: rgba(248, 113, 113, 0.14);
  --bbp-del-gutter: rgba(248, 113, 113, 0.22);
  --bbp-del-fg: #f87171;
  --bbp-hunk-bg: rgba(56, 189, 248, 0.09);
  --bbp-hunk-fg: #7dd3fc;
}

.bbp-board-slot {
  flex: 1;
  min-width: 260px;
  min-height: 0;
  display: flex;
  position: relative;
}

.bbp-board-slot > .bb-root {
  flex: 1;
  width: 100%;
  height: 100%;
}

.bbp-splitter {
  width: 6px;
  flex-shrink: 0;
  cursor: col-resize;
  background: var(--bbp-border);
  position: relative;
  z-index: 15;
  transition: background 120ms ease;
}

.bbp-splitter::after {
  content: '';
  position: absolute;
  inset: 0 -2px;
}

.bbp-splitter:hover,
.bbp-splitter-dragging {
  background: var(--bbp-accent);
}

.bbp-preview-slot {
  flex-shrink: 0;
  min-width: 280px;
  max-width: 72%;
  min-height: 0;
  display: flex;
  background: var(--bbp-bg);
}

.bbp-preview-pane {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--bbp-bg);
  color: var(--bbp-text);
  outline: none;
}

.bbp-preview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 37px;
  padding: 0 10px 0 12px;
  background: var(--bbp-bg-elevated);
  border-bottom: 1px solid var(--bbp-border);
  flex-shrink: 0;
}

.bbp-preview-title {
  display: flex;
  align-items: center;
  gap: 0;
  min-width: 0;
  overflow: hidden;
  font-size: 12px;
}

.bbp-preview-dir {
  color: var(--bbp-text-subtle);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bbp-preview-name {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--bbp-text);
  white-space: nowrap;
  flex-shrink: 0;
  margin-right: 6px;
}

.bbp-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 600;
  background: var(--bbp-bg-hover);
  color: var(--bbp-text-muted);
  white-space: nowrap;
  margin-left: 4px;
  flex-shrink: 0;
}

.bbp-tag-warn {
  background: rgba(245, 158, 11, 0.16);
  color: #d97706;
}

[data-theme="dark"] .bbp-tag-warn {
  color: #fbbf24;
}

.bbp-preview-line-chip {
  height: 19px;
  padding: 0 6px;
  border-radius: 4px;
  border: 1px solid rgba(59, 130, 246, 0.35);
  background: var(--bbp-accent-soft);
  color: var(--bbp-accent);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
  flex-shrink: 0;
}

.bbp-preview-line-chip:hover {
  opacity: 0.86;
}

.bbp-preview-actions {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

.bbp-mode-switch {
  display: inline-flex;
  align-items: center;
  padding: 1px;
  border-radius: 6px;
  border: 1px solid var(--bbp-border-strong);
  background: var(--bbp-bg);
}

.bbp-mode-btn {
  height: 20px;
  padding: 0 7px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--bbp-text-muted);
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background 100ms ease, color 100ms ease;
}

.bbp-mode-btn:hover:not(:disabled) {
  color: var(--bbp-text);
}

.bbp-mode-btn:disabled {
  opacity: 0.38;
  cursor: not-allowed;
}

.bbp-mode-btn-active {
  background: var(--bbp-accent);
  color: #ffffff;
}

.bbp-mode-btn-active:hover:not(:disabled) {
  color: #ffffff;
}

.bbp-preview-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  padding: 0 8px;
  border-radius: 5px;
  border: 1px solid var(--bbp-border-strong);
  background: var(--bbp-bg);
  color: var(--bbp-text);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  text-decoration: none;
  white-space: nowrap;
}

.bbp-preview-btn:hover {
  background: var(--bbp-bg-hover);
}

.bbp-preview-link {
  color: var(--bbp-text-muted);
}

.bbp-preview-link:hover {
  color: var(--bbp-text);
}

.bbp-preview-close {
  border: none;
  background: transparent;
  color: var(--bbp-text-muted);
  cursor: pointer;
  width: 24px;
  height: 24px;
  border-radius: 5px;
  font-size: 16px;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.bbp-preview-close:hover {
  background: var(--bbp-bg-hover);
  color: var(--bbp-text);
}

.bbp-diff-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 28px;
  padding: 3px 12px;
  background: var(--bbp-bg-elevated);
  border-bottom: 1px solid var(--bbp-border);
  font-size: 11px;
  flex-shrink: 0;
  flex-wrap: wrap;
}

.bbp-diff-meta {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex-wrap: wrap;
}

.bbp-diff-status {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.02em;
  text-transform: uppercase;
}

.bbp-diff-status-added {
  background: var(--bbp-add-bg);
  color: var(--bbp-add-fg);
}

.bbp-diff-status-modified {
  background: rgba(245, 158, 11, 0.16);
  color: #b45309;
}

[data-theme="dark"] .bbp-diff-status-modified {
  color: #fbbf24;
}

.bbp-diff-status-deleted {
  background: var(--bbp-del-bg);
  color: var(--bbp-del-fg);
}

.bbp-diff-status-renamed {
  background: var(--bbp-accent-soft);
  color: var(--bbp-accent);
}

.bbp-diff-status-unchanged {
  background: var(--bbp-bg-hover);
  color: var(--bbp-text-muted);
}

.bbp-diff-range {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10.5px;
  color: var(--bbp-text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.bbp-diff-counts {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10.5px;
  font-weight: 700;
}

.bbp-diff-stat-add {
  color: var(--bbp-add-fg);
}

.bbp-diff-stat-del {
  color: var(--bbp-del-fg);
}

.bbp-diff-jump-file {
  border: none;
  background: transparent;
  color: var(--bbp-accent);
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
  padding: 1px 4px;
  border-radius: 4px;
  white-space: nowrap;
}

.bbp-diff-jump-file:hover {
  background: var(--bbp-accent-soft);
}

.bbp-preview-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  background: var(--bbp-bg);
}

.bbp-preview-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  height: 100%;
  padding: 24px;
  color: var(--bbp-text-muted);
  font-size: 12.5px;
  text-align: center;
}

.bbp-code-lines {
  padding: 8px 0 24px;
  min-width: max-content;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
  tab-size: 2;
}

.bbp-diff-lines {
  padding-top: 0;
}

.bbp-diff-hunk-head {
  padding: 3px 12px;
  background: var(--bbp-hunk-bg);
  color: var(--bbp-hunk-fg);
  border-top: 1px solid var(--bbp-border);
  border-bottom: 1px solid var(--bbp-border);
  font-size: 11px;
  white-space: pre;
  user-select: none;
  -webkit-user-select: none;
}

.bbp-diff-lines > .bbp-diff-hunk-head:first-child {
  border-top: none;
}

.bbp-code-line {
  display: flex;
  align-items: baseline;
  padding-right: 16px;
  border-left: 3px solid transparent;
}

.bbp-code-line:hover {
  background: var(--bbp-bg-hover);
}

.bbp-diff-line-add {
  background: var(--bbp-add-bg);
}

.bbp-diff-line-add:hover {
  background: var(--bbp-add-gutter);
}

.bbp-diff-line-delete {
  background: var(--bbp-del-bg);
}

.bbp-diff-line-delete:hover {
  background: var(--bbp-del-gutter);
}

.bbp-code-line-active {
  background: rgba(59, 130, 246, 0.14);
  border-left-color: var(--bbp-accent);
}

[data-theme="dark"] .bbp-code-line-active {
  background: rgba(56, 189, 248, 0.16);
  border-left-color: #38bdf8;
}

.bbp-code-gutter {
  width: 48px;
  flex-shrink: 0;
  padding: 0 10px 0 6px;
  border: none;
  background: transparent;
  color: var(--bbp-text-subtle);
  text-align: right;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
}

.bbp-code-line-active .bbp-code-gutter,
.bbp-code-line-active .bbp-diff-gutter {
  color: var(--bbp-accent);
  font-weight: 600;
}

.bbp-diff-gutter {
  width: 40px;
  flex-shrink: 0;
  padding: 0 6px 0 4px;
  border: none;
  background: transparent;
  color: var(--bbp-text-subtle);
  text-align: right;
  font: inherit;
  font-size: 10.5px;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
}

.bbp-diff-gutter:disabled {
  cursor: default;
}

.bbp-diff-gutter-new {
  border-right: 1px solid var(--bbp-border);
  margin-right: 4px;
}

.bbp-diff-sign {
  width: 14px;
  flex-shrink: 0;
  text-align: center;
  font-weight: 700;
  user-select: none;
  -webkit-user-select: none;
  color: var(--bbp-text-subtle);
}

.bbp-diff-sign-add {
  color: var(--bbp-add-fg);
}

.bbp-diff-sign-delete {
  color: var(--bbp-del-fg);
}

.bbp-code-text {
  white-space: pre;
  user-select: text;
  -webkit-user-select: text;
  color: var(--bbp-text);
}

/* Crisp light/dark syntax tokens */
.bbp-tok-comment { color: #64748b; font-style: italic; }
.bbp-tok-string  { color: #059669; }
.bbp-tok-keyword { color: #7c3aed; font-weight: 500; }
.bbp-tok-type    { color: #0284c7; }
.bbp-tok-number  { color: #d97706; }

[data-theme="dark"] .bbp-tok-comment { color: #64748b; }
[data-theme="dark"] .bbp-tok-string  { color: #34d399; }
[data-theme="dark"] .bbp-tok-keyword { color: #c084fc; }
[data-theme="dark"] .bbp-tok-type    { color: #38bdf8; }
[data-theme="dark"] .bbp-tok-number  { color: #fbbf24; }

.bbp-preview-truncated-note {
  margin: 12px 16px 0;
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid var(--bbp-border);
  background: var(--bbp-bg-elevated);
  color: var(--bbp-text-muted);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 11.5px;
}

@media (max-width: 760px) {
  .bbp-splitter {
    display: none;
  }
  .bbp-preview-slot {
    position: absolute;
    inset: 0;
    width: 100% !important;
    max-width: 100%;
    min-width: 0;
    z-index: 30;
  }
}
`;
