export const STANDALONE_SHELL_STYLES = `
*, *::before, *::after {
  box-sizing: border-box;
}

html, body, #root {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
}

.bbs-shell {
  --bbs-stage-bg: #e8edf5;
  --bbs-frame-border: #cbd5e1;
  --bbs-frame-shadow: 0 2px 14px rgba(15, 23, 42, 0.08), 0 1px 2px rgba(15, 23, 42, 0.05);

  --bbs-nav-bg: #0f172a;
  --bbs-nav-border: #1e293b;
  --bbs-nav-text: #f8fafc;
  --bbs-nav-muted: #94a3b8;
  --bbs-nav-subtle: #64748b;
  --bbs-nav-btn-bg: rgba(255, 255, 255, 0.07);
  --bbs-nav-btn-border: rgba(255, 255, 255, 0.14);
  --bbs-nav-btn-hover: rgba(255, 255, 255, 0.13);
  --bbs-nav-btn-hover-border: rgba(255, 255, 255, 0.24);
  --bbs-nav-accent: #38bdf8;
  --bbs-nav-accent-soft: rgba(56, 189, 248, 0.15);
  --bbs-nav-accent-border: rgba(56, 189, 248, 0.36);
  --bbs-nav-green: #22c55e;
  --bbs-nav-green-soft: rgba(34, 197, 94, 0.15);
  --bbs-nav-green-border: rgba(34, 197, 94, 0.38);

  --bbs-bg: #ffffff;
  --bbs-bg-elevated: #f8fafc;
  --bbs-bg-hover: rgba(15, 23, 42, 0.06);
  --bbs-border: #e2e8f0;
  --bbs-border-strong: #cbd5e1;
  --bbs-text: #0f172a;
  --bbs-text-muted: #475569;
  --bbs-text-subtle: #64748b;
  --bbs-accent: #2563eb;
  --bbs-accent-soft: rgba(37, 99, 235, 0.1);
  --bbs-success: #16a34a;
  --bbs-error: #dc2626;
  --bbs-shadow: 0 14px 36px rgba(15, 23, 42, 0.2);

  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100dvh;
  background: var(--bbs-stage-bg);
  color: var(--bbs-text);
  position: relative;
}

[data-theme="dark"] .bbs-shell {
  --bbs-stage-bg: #070a10;
  --bbs-frame-border: #243044;
  --bbs-frame-shadow: 0 6px 24px rgba(0, 0, 0, 0.55);

  --bbs-nav-bg: #070a10;
  --bbs-nav-border: #172030;

  --bbs-bg: #0f141c;
  --bbs-bg-elevated: #161d27;
  --bbs-bg-hover: rgba(255, 255, 255, 0.08);
  --bbs-border: #2a3547;
  --bbs-border-strong: #3a4860;
  --bbs-text: #e2e8f0;
  --bbs-text-muted: #94a3b8;
  --bbs-text-subtle: #64748b;
  --bbs-accent: #3b82f6;
  --bbs-accent-soft: rgba(59, 130, 246, 0.16);
  --bbs-success: #22c55e;
  --bbs-error: #ef4444;
  --bbs-shadow: 0 16px 40px rgba(0, 0, 0, 0.62);
}

.bbs-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  height: 44px;
  padding: 0 12px;
  background: var(--bbs-nav-bg);
  border-bottom: 1px solid var(--bbs-nav-border);
  color: var(--bbs-nav-text);
  flex-shrink: 0;
  position: relative;
  z-index: 40;
}

.bbs-left,
.bbs-right {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.bbs-brand {
  font-size: 13px;
  font-weight: 600;
  letter-spacing: -0.015em;
  color: var(--bbs-nav-text);
  white-space: nowrap;
}

.bbs-sep {
  width: 1px;
  height: 15px;
  background: rgba(148, 163, 184, 0.24);
  flex-shrink: 0;
}

.bbs-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 27px;
  padding: 0 9px;
  border-radius: 6px;
  border: 1px solid var(--bbs-nav-btn-border);
  background: var(--bbs-nav-btn-bg);
  color: var(--bbs-nav-text);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 120ms ease, border-color 120ms ease, color 120ms ease;
}

.bbs-btn:hover {
  background: var(--bbs-nav-btn-hover);
  border-color: var(--bbs-nav-btn-hover-border);
}

.bbs-btn[aria-expanded="true"] {
  border-color: var(--bbs-nav-accent-border);
  background: var(--bbs-nav-accent-soft);
  color: var(--bbs-nav-accent);
}

.bbs-ws-trigger {
  max-width: 280px;
  padding: 0 9px;
}

.bbs-ws-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}

.bbs-kbd-hint {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10px;
  color: var(--bbs-nav-muted);
  padding: 0 4px;
  border-radius: 3px;
  border: 1px solid rgba(148, 163, 184, 0.24);
}

.bbs-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--bbs-nav-subtle);
  flex-shrink: 0;
}

.bbs-dot-live {
  background: var(--bbs-nav-green);
  box-shadow: 0 0 0 2px rgba(34, 197, 94, 0.25);
}

.bbs-dot-warn {
  background: #f59e0b;
}

.bbs-follow-on {
  border-color: var(--bbs-nav-green-border);
  background: var(--bbs-nav-green-soft);
  color: #bbf7d0;
}

.bbs-reconnecting-pill {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid rgba(245, 158, 11, 0.36);
  background: rgba(245, 158, 11, 0.14);
  color: #fde68a;
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
}

.bbs-stage {
  flex: 1;
  min-height: 0;
  padding: 10px;
  display: flex;
  background: var(--bbs-stage-bg);
}

.bbs-frame {
  flex: 1;
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: row;
  position: relative;
  border-radius: 10px;
  border: 1px solid var(--bbs-frame-border);
  box-shadow: var(--bbs-frame-shadow);
  background: var(--bbs-bg);
  overflow: hidden;
}

.bbs-popover {
  position: absolute;
  top: 50px;
  width: min(440px, calc(100vw - 24px));
  max-height: calc(100dvh - 66px);
  overflow-y: auto;
  padding: 14px 16px;
  border-radius: 10px;
  border: 1px solid var(--bbs-border);
  background: var(--bbs-bg-elevated);
  color: var(--bbs-text);
  box-shadow: var(--bbs-shadow);
  z-index: 60;
}

.bbs-popover-left {
  left: 12px;
}

.bbs-popover-right {
  right: 12px;
}

.bbs-pop-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.bbs-pop-title {
  font-size: 13px;
  font-weight: 600;
}

.bbs-pop-close {
  border: none;
  background: transparent;
  color: var(--bbs-text-muted);
  cursor: pointer;
  width: 24px;
  height: 24px;
  border-radius: 5px;
  font-size: 15px;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.bbs-pop-close:hover {
  background: var(--bbs-bg-hover);
  color: var(--bbs-text);
}

.bbs-input-row {
  display: flex;
  gap: 6px;
}

.bbs-input {
  flex: 1;
  min-width: 0;
  height: 30px;
  padding: 0 9px;
  border-radius: 6px;
  border: 1px solid var(--bbs-border-strong);
  background: var(--bbs-bg);
  color: var(--bbs-text);
  font-size: 12px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

.bbs-input:focus {
  outline: none;
  border-color: var(--bbs-accent);
}

.bbs-action-btn {
  height: 30px;
  padding: 0 11px;
  border-radius: 6px;
  border: 1px solid var(--bbs-accent);
  background: var(--bbs-accent);
  color: #ffffff;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

.bbs-action-btn:hover {
  opacity: 0.92;
}

.bbs-action-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.bbs-error-line {
  margin-top: 6px;
  font-size: 11.5px;
  color: var(--bbs-error);
}

.bbs-section-label {
  margin: 12px 0 6px;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--bbs-text-subtle);
}

.bbs-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.bbs-ws-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 7px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--bbs-text);
  text-align: left;
  cursor: pointer;
  width: 100%;
}

.bbs-ws-item:hover {
  background: var(--bbs-bg-hover);
}

.bbs-ws-item-active {
  background: var(--bbs-accent-soft);
  border-color: rgba(59, 130, 246, 0.35);
}

.bbs-ws-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.bbs-ws-row-top {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
}

.bbs-ws-path {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10.5px;
  color: var(--bbs-text-subtle);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bbs-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 600;
  background: var(--bbs-bg-hover);
  color: var(--bbs-text-muted);
  white-space: nowrap;
}

.bbs-tag-green {
  background: rgba(34, 197, 94, 0.14);
  color: var(--bbs-success);
}

.bbs-icon-mini {
  border: none;
  background: transparent;
  color: var(--bbs-text-subtle);
  width: 22px;
  height: 22px;
  border-radius: 4px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  flex-shrink: 0;
}

.bbs-icon-mini:hover {
  background: var(--bbs-bg-hover);
  color: var(--bbs-text);
}

.bbs-icon-mini-pinned {
  color: #f59e0b;
}

.bbs-tabs {
  display: flex;
  gap: 4px;
  margin-bottom: 10px;
  flex-wrap: wrap;
}

.bbs-tab {
  height: 25px;
  padding: 0 9px;
  border-radius: 5px;
  border: 1px solid var(--bbs-border);
  background: var(--bbs-bg);
  color: var(--bbs-text-muted);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}

.bbs-tab-active {
  border-color: var(--bbs-accent);
  background: var(--bbs-accent-soft);
  color: var(--bbs-accent);
  font-weight: 600;
}

.bbs-code-box {
  position: relative;
  padding: 9px 10px;
  border-radius: 7px;
  border: 1px solid var(--bbs-border);
  background: var(--bbs-bg);
}

.bbs-code-box pre {
  margin: 0;
  overflow-x: auto;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  line-height: 1.45;
  color: var(--bbs-text);
}

.bbs-copy-float {
  position: absolute;
  top: 6px;
  right: 6px;
  height: 22px;
  padding: 0 8px;
  border-radius: 4px;
  border: 1px solid var(--bbs-border-strong);
  background: var(--bbs-bg-elevated);
  color: var(--bbs-text);
  font-size: 10.5px;
  font-weight: 500;
  cursor: pointer;
}

.bbs-copy-float:hover {
  background: var(--bbs-bg-hover);
}

.bbs-help-note {
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--bbs-text-muted);
  margin: 0 0 8px;
}

.bbs-help-note code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--bbs-bg-hover);
  color: var(--bbs-text);
}

.bbs-activity-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 150px;
  overflow-y: auto;
}

.bbs-activity-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 7px;
  border-radius: 6px;
  background: var(--bbs-bg);
  border: 1px solid var(--bbs-border);
  font-size: 11px;
}

.bbs-setting-group {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.bbs-field-label {
  display: block;
  font-size: 11.5px;
  font-weight: 600;
  margin-bottom: 5px;
}

.bbs-select {
  width: 100%;
  height: 30px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--bbs-border-strong);
  background: var(--bbs-bg);
  color: var(--bbs-text);
  font-size: 12px;
}

.bbs-toggle-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 10px;
  border-radius: 7px;
  border: 1px solid var(--bbs-border);
  background: var(--bbs-bg);
  cursor: pointer;
}

.bbs-toggle-title {
  font-size: 12px;
  font-weight: 600;
}

.bbs-toggle-desc {
  font-size: 11px;
  color: var(--bbs-text-muted);
  margin-top: 2px;
}

.bbs-toast {
  position: absolute;
  bottom: 22px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border-radius: 9px;
  background: #0f172a;
  color: #f8fafc;
  border: 1px solid #334155;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.35);
  font-size: 12px;
  z-index: 70;
  max-width: calc(100vw - 24px);
}

.bbs-toast-btn {
  height: 24px;
  padding: 0 9px;
  border-radius: 5px;
  border: none;
  background: #2563eb;
  color: #ffffff;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}

.bbs-toast-dismiss {
  border: none;
  background: transparent;
  color: #94a3b8;
  cursor: pointer;
  font-size: 14px;
  padding: 0 4px;
}

.bbs-status-screen {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 24px;
  text-align: center;
  color: var(--bbs-text-muted);
  font-size: 13px;
}

.bbs-status-sub {
  font-size: 11.5px;
  color: var(--bbs-text-subtle);
  max-width: 360px;
}

@media (max-width: 720px) {
  .bbs-brand,
  .bbs-sep,
  .bbs-kbd-hint,
  .bbs-btn-label {
    display: none;
  }
  .bbs-header {
    height: 40px;
    padding: 0 8px;
  }
  .bbs-stage {
    padding: 0;
  }
  .bbs-frame {
    border-radius: 0;
    border: none;
    box-shadow: none;
  }
  .bbs-popover {
    top: 46px;
    left: 8px;
    right: 8px;
    width: auto;
  }
}
`;
