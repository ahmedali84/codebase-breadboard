export const DEMO_SHELL_STYLES = `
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

.bbd-shell {
  /* Light mode stage & popover palette */
  --bbd-stage-bg: #e8edf5;
  --bbd-frame-border: #cbd5e1;
  --bbd-frame-shadow: 0 2px 14px rgba(15, 23, 42, 0.08), 0 1px 2px rgba(15, 23, 42, 0.05);

  /* Always-dark contrasting site header */
  --bbd-nav-bg: #0f172a;
  --bbd-nav-border: #1e293b;
  --bbd-nav-text: #f8fafc;
  --bbd-nav-muted: #94a3b8;
  --bbd-nav-subtle: #64748b;
  --bbd-nav-btn-bg: rgba(255, 255, 255, 0.07);
  --bbd-nav-btn-border: rgba(255, 255, 255, 0.14);
  --bbd-nav-btn-hover: rgba(255, 255, 255, 0.13);
  --bbd-nav-btn-hover-border: rgba(255, 255, 255, 0.24);
  --bbd-nav-accent: #38bdf8;
  --bbd-nav-accent-soft: rgba(56, 189, 248, 0.14);
  --bbd-nav-accent-border: rgba(56, 189, 248, 0.34);

  /* Popover & status surfaces (theme-aware) */
  --bbd-bg: #ffffff;
  --bbd-bg-elevated: #f8fafc;
  --bbd-bg-hover: rgba(15, 23, 42, 0.06);
  --bbd-border: #e2e8f0;
  --bbd-border-strong: #cbd5e1;
  --bbd-text: #0f172a;
  --bbd-text-muted: #475569;
  --bbd-text-subtle: #64748b;
  --bbd-accent: #2563eb;
  --bbd-shadow: 0 14px 36px rgba(15, 23, 42, 0.18);

  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100dvh;
  background: var(--bbd-stage-bg);
  color: var(--bbd-text);
}

[data-theme="dark"] .bbd-shell {
  --bbd-stage-bg: #070a10;
  --bbd-frame-border: #243044;
  --bbd-frame-shadow: 0 6px 24px rgba(0, 0, 0, 0.55);

  --bbd-nav-bg: #070a10;
  --bbd-nav-border: #172030;

  --bbd-bg: #0f141c;
  --bbd-bg-elevated: #161d27;
  --bbd-bg-hover: rgba(255, 255, 255, 0.08);
  --bbd-border: #2a3547;
  --bbd-border-strong: #3a4860;
  --bbd-text: #e2e8f0;
  --bbd-text-muted: #94a3b8;
  --bbd-text-subtle: #64748b;
  --bbd-accent: #3b82f6;
  --bbd-shadow: 0 16px 40px rgba(0, 0, 0, 0.6);
}

.bbd-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  height: 44px;
  padding: 0 14px;
  background: var(--bbd-nav-bg);
  border-bottom: 1px solid var(--bbd-nav-border);
  color: var(--bbd-nav-text);
  flex-shrink: 0;
  position: relative;
  z-index: 40;
}

.bbd-brand {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
}

.bbd-title {
  font-size: 13.5px;
  font-weight: 600;
  letter-spacing: -0.015em;
  color: var(--bbd-nav-text);
  text-decoration: none;
  white-space: nowrap;
}

.bbd-title:hover {
  opacity: 0.88;
}

.bbd-pill {
  display: inline-flex;
  align-items: center;
  height: 19px;
  padding: 0 7px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.025em;
  color: var(--bbd-nav-accent);
  background: var(--bbd-nav-accent-soft);
  border: 1px solid rgba(56, 189, 248, 0.22);
  white-space: nowrap;
}

.bbd-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.bbd-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 27px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid var(--bbd-nav-btn-border);
  background: var(--bbd-nav-btn-bg);
  color: var(--bbd-nav-text);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  text-decoration: none;
  white-space: nowrap;
  transition: background 120ms ease, border-color 120ms ease, color 120ms ease;
}

.bbd-btn:hover {
  background: var(--bbd-nav-btn-hover);
  border-color: var(--bbd-nav-btn-hover-border);
}

.bbd-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.bbd-btn[aria-expanded="true"] {
  border-color: var(--bbd-nav-accent-border);
  background: var(--bbd-nav-accent-soft);
  color: var(--bbd-nav-accent);
}

.bbd-btn-icon {
  padding: 0 8px;
}

.bbd-btn-primary {
  border-color: #3b82f6;
  background: #2563eb;
  color: #ffffff;
}

.bbd-btn-primary:hover {
  background: #1d4ed8;
  border-color: #60a5fa;
}

.bbd-btn-primary[aria-expanded="true"] {
  background: #1d4ed8;
  border-color: #93c5fd;
  color: #ffffff;
}

.bbd-stage {
  flex: 1;
  min-height: 0;
  padding: 10px;
  display: flex;
  background: var(--bbd-stage-bg);
}

.bbd-frame {
  flex: 1;
  min-height: 0;
  min-width: 0;
  display: flex;
  position: relative;
  border-radius: 10px;
  border: 1px solid var(--bbd-frame-border);
  box-shadow: var(--bbd-frame-shadow);
  background: var(--bbd-bg);
  overflow: hidden;
}

.bbd-frame > .bb-root {
  flex: 1;
  width: 100%;
  height: 100%;
}

.bbd-popover {
  position: absolute;
  top: 50px;
  right: 14px;
  width: min(376px, calc(100vw - 28px));
  max-height: calc(100dvh - 66px);
  overflow-y: auto;
  padding: 14px 16px;
  border-radius: 10px;
  border: 1px solid var(--bbd-border);
  background: var(--bbd-bg-elevated);
  color: var(--bbd-text);
  box-shadow: var(--bbd-shadow);
  z-index: 60;
}

.bbd-popover-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.bbd-popover-title {
  font-size: 13px;
  font-weight: 600;
}

.bbd-popover-close {
  border: none;
  background: transparent;
  color: var(--bbd-text-muted);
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

.bbd-popover-close:hover {
  background: var(--bbd-bg-hover);
  color: var(--bbd-text);
}

.bbd-tips-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 12px;
  line-height: 1.45;
  color: var(--bbd-text-muted);
}

.bbd-tips-list strong {
  color: var(--bbd-text);
  font-weight: 600;
}

.bbd-tips-list kbd {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid var(--bbd-border-strong);
  background: var(--bbd-bg);
  color: var(--bbd-text);
}

.bbd-install-group {
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 12px;
  color: var(--bbd-text-muted);
}

.bbd-install-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--bbd-text);
  margin-bottom: 4px;
}

.bbd-code-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid var(--bbd-border);
  background: var(--bbd-bg);
}

.bbd-code-row code {
  flex: 1;
  min-width: 0;
  overflow-x: auto;
  white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  color: var(--bbd-text);
}

.bbd-copy-btn {
  flex-shrink: 0;
  height: 22px;
  padding: 0 7px;
  border-radius: 4px;
  border: 1px solid var(--bbd-border);
  background: var(--bbd-bg-elevated);
  color: var(--bbd-text);
  font-size: 10.5px;
  font-weight: 500;
  cursor: pointer;
}

.bbd-copy-btn:hover {
  border-color: var(--bbd-border-strong);
  background: var(--bbd-bg-hover);
}

.bbd-popover-footer {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--bbd-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11.5px;
}

.bbd-popover-footer a {
  color: var(--bbd-accent);
  text-decoration: none;
  font-weight: 500;
}

.bbd-popover-footer a:hover {
  text-decoration: underline;
}

.bbd-status-screen {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 24px;
  text-align: center;
  color: var(--bbd-text-muted);
  font-size: 13px;
}

.bbd-status-screen .bbd-retry-btn {
  height: 28px;
  padding: 0 12px;
  border-radius: 6px;
  border: 1px solid var(--bbd-border-strong);
  background: var(--bbd-bg-elevated);
  color: var(--bbd-text);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.bbd-status-screen .bbd-retry-btn:hover {
  background: var(--bbd-bg-hover);
}

@media (max-width: 680px) {
  .bbd-btn-label {
    display: none;
  }
  .bbd-header {
    height: 40px;
    padding: 0 10px;
  }
  .bbd-stage {
    padding: 0;
  }
  .bbd-frame {
    border-radius: 0;
    border: none;
    box-shadow: none;
  }
  .bbd-popover {
    top: 46px;
    right: 10px;
  }
}
`;
