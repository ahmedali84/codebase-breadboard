export const BREADBOARD_STYLES = `
.bb-root {
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  min-height: 0;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.4;
  overflow: hidden;
  user-select: none;
}

.bb-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  flex-shrink: 0;
}

.bb-topbar-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.bb-title {
  font-weight: 600;
  font-size: 13px;
  color: var(--dsw-alias-label-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.bb-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  border: 1px solid var(--dsw-alias-border-l1);
  white-space: nowrap;
}

.bb-badge-ok {
  color: var(--dsw-alias-state-success-primary);
}

.bb-badge-warn {
  color: var(--dsw-alias-state-warn-primary);
}

.bb-badge-err {
  color: var(--dsw-alias-state-error-primary);
}

.bb-topbar-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.bb-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-button-tool-bar-fill);
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background 120ms ease;
}

.bb-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
}

.bb-btn:disabled {
  opacity: 0.55;
  cursor: default;
}

.bb-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.bb-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
}

.bb-center-card {
  margin: auto;
  max-width: 380px;
  width: 100%;
  padding: 18px 16px;
  border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.bb-card-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}

.bb-card-desc {
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
  user-select: text;
  word-break: break-word;
}

.bb-code {
  padding: 7px 10px;
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2);
  border: 1px solid var(--dsw-alias-border-l1);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  color: var(--dsw-alias-label-primary);
  user-select: text;
  overflow-x: auto;
}

.bb-workspace-line {
  font-size: 11.5px;
  color: var(--dsw-alias-label-tertiary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  user-select: text;
}

.bb-section-heading {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--dsw-alias-label-tertiary);
  margin-bottom: 4px;
}

.bb-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.bb-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  font-size: 11.5px;
  color: var(--dsw-alias-label-secondary);
}

.bb-dot {
  width: 8px;
  height: 8px;
  border-radius: 2px;
  flex-shrink: 0;
}

.bb-rails-preview {
  display: flex;
  gap: 10px;
  overflow-x: auto;
  padding-bottom: 6px;
  align-items: flex-start;
}

.bb-rail-card {
  min-width: 170px;
  max-width: 220px;
  flex: 0 0 auto;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  overflow: hidden;
}

.bb-rail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 7px 9px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  font-weight: 600;
  font-size: 12px;
}

.bb-rail-count {
  font-size: 11px;
  font-weight: 500;
  color: var(--dsw-alias-label-tertiary);
}

.bb-rail-body {
  padding: 6px 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.bb-subdir-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--dsw-alias-label-tertiary);
  padding: 2px 2px 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.bb-pin-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 3px 5px;
  border-radius: 5px;
  font-size: 12px;
}

.bb-pin-row:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}

.bb-pin-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.bb-pin-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--dsw-alias-label-primary);
}

.bb-pin-orphan .bb-pin-name {
  color: var(--dsw-alias-label-tertiary);
}

.bb-pin-box {
  width: 11px;
  height: 11px;
  border-radius: 3px;
  flex-shrink: 0;
  box-sizing: border-box;
}

.bb-pin-meta {
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.bb-statusbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 5px 12px;
  border-top: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  font-size: 11px;
  color: var(--dsw-alias-label-secondary);
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}

.bb-status-group {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

@keyframes bb-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

.bb-spinner {
  width: 13px;
  height: 13px;
  border-radius: 50%;
  border: 2px solid var(--dsw-alias-border-l2);
  border-top-color: var(--dsw-alias-brand-primary);
  animation: bb-spin 0.8s linear infinite;
  flex-shrink: 0;
}
`;
