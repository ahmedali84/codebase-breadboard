import { WIRE_IN_COLOR, WIRE_OUT_COLOR } from './canvas/model.js';

export const BREADBOARD_STYLES = `
.bb-root,
.bb-root *,
.bb-root *::before,
.bb-root *::after {
  box-sizing: border-box;
}

.bb-root {
  --bb-wire-out: ${WIRE_OUT_COLOR};
  --bb-wire-in: ${WIRE_IN_COLOR};
  --bb-focus-accent: #7c3aed;
  --bb-focus-accent-hover: #6d28d9;
  --bb-focus-soft: rgba(124, 58, 237, 0.10);
  --bb-focus-soft-strong: rgba(124, 58, 237, 0.18);
  --bb-focus-border: rgba(124, 58, 237, 0.42);
  --bb-search-accent: #eab308;
  --bb-search-mark: rgba(234, 179, 8, 0.30);
  --bb-search-soft: rgba(234, 179, 8, 0.14);
  --bb-search-border: rgba(234, 179, 8, 0.65);
  --bb-search-peek-border: rgba(234, 179, 8, 0.45);
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  min-height: 0;
  position: relative;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.4;
  overflow: hidden;
  user-select: none;
}

.bb-root:focus {
  outline: none;
}

/* Top bar */
.bb-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  flex-shrink: 0;
}

.bb-topbar.bb-topbar-focus {
  border-bottom-color: var(--bb-focus-border);
}

.bb-topbar-left {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
}

.bb-title {
  font-weight: 600;
  font-size: 13px;
  color: var(--dsw-alias-label-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

.bb-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 500;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  border: 1px solid var(--dsw-alias-border-l1);
  white-space: nowrap;
  flex: 0 0 auto;
}

.bb-badge-ok { color: var(--dsw-alias-state-success-primary); }
.bb-badge-warn { color: var(--dsw-alias-state-warn-primary); }
.bb-badge-err { color: var(--dsw-alias-state-error-primary); }
.bb-badge-focus {
  color: var(--bb-focus-accent);
  background: var(--bb-focus-soft);
  border-color: var(--bb-focus-border);
}

/* Map / Diff view switch (replaces the old static kind badge) */
.bb-viewswitch {
  display: inline-flex;
  align-items: center;
  padding: 1px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  flex: 0 0 auto;
}

.bb-viewswitch-btn {
  padding: 0 7px;
  height: 17px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 500;
  line-height: 17px;
  cursor: pointer;
}

.bb-viewswitch-btn:hover:not(:disabled) {
  color: var(--dsw-alias-label-primary);
}

.bb-viewswitch-btn.bb-viewswitch-active {
  background: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-label-primary-inverted);
}

.bb-viewswitch-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.bb-topbar-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

/* Diff comparison bar */
.bb-diffbar {
  position: relative;
  z-index: 20;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 5px 10px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-base);
  flex-shrink: 0;
  font-size: 11px;
}

.bb-diffbar-head {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
  min-width: 0;
}

.bb-diffbar-label {
  color: var(--dsw-alias-label-tertiary);
  font-weight: 500;
  flex: 0 0 auto;
}

.bb-diffbar-span {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
}

.bb-diffrange-panel {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.bb-diffrange-row {
  position: relative;
  display: grid;
  grid-template-columns: 42px minmax(0, 1fr);
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.bb-diffrange-label {
  color: var(--dsw-alias-label-tertiary);
  font-size: 10.5px;
  font-weight: 500;
  white-space: nowrap;
}

.bb-diffrange-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 7px;
  border-radius: 5px;
  border: 1px solid var(--dsw-alias-state-error-primary);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
}

.bb-diffrange-error > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

/* Searchable commit combobox */
.bb-combobox {
  min-width: 0;
  width: 100%;
}

.bb-combobox-trigger {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  height: 24px;
  padding: 0 7px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 11.5px;
  text-align: left;
  cursor: pointer;
  min-width: 0;
}

.bb-combobox-trigger:hover:not(:disabled) {
  border-color: var(--dsw-alias-border-l2);
  background: var(--dsw-alias-interactive-bg-hover);
}

.bb-combobox-trigger.bb-combobox-open,
.bb-combobox-trigger:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: -1px;
}

.bb-combobox-trigger:disabled {
  opacity: 0.55;
  cursor: default;
}

.bb-combobox-sha {
  flex: 0 0 auto;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
}

.bb-combobox-sha-wt {
  color: var(--dsw-alias-brand-primary);
  font-weight: 600;
}

.bb-combobox-subject {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsw-alias-label-primary);
}

.bb-combobox-placeholder {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsw-alias-label-tertiary);
}

.bb-combobox-tag {
  flex: 0 0 auto;
  padding: 0 5px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-tertiary);
  font-size: 9.5px;
  font-weight: 500;
  line-height: 15px;
}

.bb-combobox-tag-head {
  border-color: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-brand-primary);
}

.bb-combobox-caret {
  flex: 0 0 auto;
  margin-left: auto;
  color: var(--dsw-alias-label-tertiary);
  font-size: 10px;
  line-height: 1;
}

.bb-combobox-popover {
  position: absolute;
  top: calc(100% + 3px);
  left: 0;
  right: 0;
  z-index: 25;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 7px;
  background: var(--dsw-alias-bg-layer-3);
  box-shadow: 0 8px 24px var(--dsw-alias-bg-mask-3);
  overflow: hidden;
}

.bb-combobox-searchwrap {
  position: relative;
  display: flex;
  align-items: center;
  padding: 5px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
}

.bb-combobox-search {
  width: 100%;
  height: 24px;
  padding: 0 22px 0 7px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 5px;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 11.5px;
  user-select: text;
}

.bb-combobox-search:focus {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: -1px;
}

.bb-combobox-clear {
  position: absolute;
  right: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}

.bb-combobox-clear:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

.bb-combobox-list {
  max-height: min(230px, 45vh);
  overflow-y: auto;
  padding: 3px;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.bb-combobox-option {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 5px 7px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 11.5px;
  text-align: left;
  cursor: pointer;
  min-width: 0;
}

.bb-combobox-option .bb-combobox-sha {
  width: 48px;
}

.bb-combobox-option-active {
  background: var(--dsw-alias-interactive-bg-hover);
}

.bb-combobox-option-selected .bb-combobox-subject {
  font-weight: 600;
}

.bb-combobox-option-selected {
  box-shadow: inset 2px 0 0 var(--dsw-alias-brand-primary);
}

.bb-combobox-empty {
  padding: 10px 8px;
  text-align: center;
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary);
}

.bb-combobox-footer {
  padding: 4px 8px;
  border-top: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-tertiary);
  font-size: 10px;
}

.bb-select {
  height: 24px;
  padding: 0 6px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 11.5px;
  max-width: 140px;
  cursor: pointer;
}

.bb-select:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: -1px;
}

/* Diff stats and status badges */
.bb-diffstats {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
}

.bb-diffstat-added { color: var(--dsw-alias-state-success-primary); }
.bb-diffstat-modified,
.bb-diffstat-deleted { color: var(--dsw-alias-state-error-primary); }

.bb-diffrange {
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 190px;
}

.bb-diff-badge-added { color: var(--dsw-alias-state-success-primary); }
.bb-diff-badge-modified,
.bb-diff-badge-deleted { color: var(--dsw-alias-state-error-primary); }
.bb-diff-badge-unchanged { color: var(--dsw-alias-label-tertiary); }

/* Buttons */
.bb-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-button-tool-bar-fill);
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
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

.bb-btn-small {
  padding: 2px 8px;
  font-size: 11px;
  border-radius: 5px;
  line-height: 18px;
}

.bb-btn-quiet {
  padding: 2px 7px;
  border-color: transparent;
  background: transparent;
  font-size: 13px;
  color: var(--dsw-alias-label-secondary);
}

/* Standout Exit Focus pill in the Top Bar */
.bb-btn-focus-exit {
  padding: 3px 10px;
  border-radius: 999px;
  border-color: var(--bb-focus-accent);
  background: var(--bb-focus-accent);
  color: #ffffff;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 18px;
}

.bb-btn-focus-exit:hover:not(:disabled) {
  background: var(--bb-focus-accent-hover);
  border-color: var(--bb-focus-accent-hover);
}

.bb-btn-focus-subtle {
  border-color: var(--bb-focus-border);
  background: var(--bb-focus-soft);
  color: var(--bb-focus-accent);
  font-weight: 600;
}

.bb-btn-focus-subtle:hover:not(:disabled) {
  background: var(--bb-focus-soft-strong);
  border-color: var(--bb-focus-accent);
}

.bb-focus-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #ffffff;
  flex: 0 0 auto;
}

/* Slim Focus status strip below the Top Bar */
.bb-focusbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 10px;
  border-bottom: 1px solid var(--bb-focus-border);
  background: var(--bb-focus-soft);
  font-size: 11px;
  color: var(--dsw-alias-label-primary);
  flex-shrink: 0;
}

.bb-focusbar-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1 1 auto;
}

.bb-focusbar-back {
  flex: 0 0 auto;
  padding: 1px 6px;
  border: 1px solid var(--bb-focus-border);
  border-radius: 4px;
  background: transparent;
  color: var(--bb-focus-accent);
  font: inherit;
  font-size: 10.5px;
  font-weight: 600;
  line-height: 16px;
  cursor: pointer;
}

.bb-focusbar-back:hover {
  background: var(--bb-focus-soft-strong);
  border-color: var(--bb-focus-accent);
}

.bb-focusbar-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--bb-focus-accent);
  flex: 0 0 auto;
}

.bb-focusbar-label {
  font-weight: 600;
  color: var(--bb-focus-accent);
  flex: 0 0 auto;
}

.bb-focusbar-target {
  min-width: 0;
  padding: 1px 4px;
  margin: -1px 0 -1px -4px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font: inherit;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
  text-align: left;
  cursor: pointer;
  transition: background 120ms ease;
}

.bb-focusbar-target:hover {
  background: var(--bb-focus-soft-strong);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.bb-focusbar-target:focus-visible {
  outline: 2px solid var(--bb-focus-accent);
  outline-offset: -1px;
}

.bb-focusbar-count {
  flex: 0 0 auto;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-secondary);
}

.bb-iconbtn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-family: inherit;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}

.bb-iconbtn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

.bb-iconbtn:disabled {
  opacity: 0.4;
  cursor: default;
}

.bb-centerbtn svg,
.bb-copybtn svg {
  display: block;
}

.bb-copybtn[data-copy-state="error"] {
  color: var(--dsw-alias-state-error-primary);
}

/* Main area */
.bb-main {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.bb-center-wrap {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 12px;
  display: flex;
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

.bb-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 8px 10px 0;
  padding: 6px 9px;
  border-radius: 7px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  font-size: 11.5px;
  color: var(--dsw-alias-label-secondary);
  flex: 0 0 auto;
}

.bb-banner-text {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.bb-banner-text > span:last-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bb-banner-warn {
  border-color: var(--dsw-alias-state-warn-primary);
}

.bb-banner-error {
  border-color: var(--dsw-alias-state-error-primary);
  color: var(--dsw-alias-label-secondary);
}

.bb-banner-info {
  border-color: var(--dsw-alias-brand-primary);
}

.bb-banner .bb-btn {
  flex: 0 0 auto;
}

/* Canvas viewport */
.bb-canvas-wrap {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  position: relative;
}

.bb-canvas-wrap.bb-focus-mode::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 10;
  box-shadow: inset 0 0 0 2px var(--bb-focus-border);
}

.bb-canvas-wrap.bb-focus-mode .bb-canvas {
  background-image: radial-gradient(var(--bb-focus-soft-strong) 1px, transparent 1px);
  background-size: 16px 16px;
}

.bb-canvas {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  position: relative;
  overscroll-behavior: contain;
  background: var(--dsw-alias-bg-base);
}

.bb-spacer {
  position: relative;
}

.bb-content {
  position: absolute;
  top: 0;
  left: 0;
  width: max-content;
  padding: 16px 48px 40px 16px;
  will-change: transform;
}

/* Rails */
.bb-rails {
  display: flex;
  align-items: flex-start;
  gap: 28px;
  position: relative;
  z-index: 1;
}

.bb-rail {
  position: relative;
  width: 190px;
  flex: 0 0 190px;
  min-width: 0;
}

.bb-rail.bb-dragging {
  opacity: 0.5;
}

.bb-rail.bb-drop-before::before,
.bb-rail.bb-drop-after::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  border-radius: 2px;
  background: var(--dsw-alias-brand-primary);
  z-index: 3;
  pointer-events: none;
}

.bb-rail.bb-drop-before::before {
  left: -15px;
}

.bb-rail.bb-drop-after::after {
  right: -15px;
}

.bb-rail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 0 2px 7px;
  margin-bottom: 7px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
}

.bb-rail-grip {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 auto;
  min-width: 0;
  cursor: grab;
}

.bb-rail-grip:active {
  cursor: grabbing;
}

.bb-rail-grip-static,
.bb-rail-grip-static:active {
  cursor: default;
}

.bb-rail-name {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bb-rail-count {
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
  flex: 0 0 auto;
}

.bb-rail-hide {
  flex: 0 0 auto;
  padding: 0 2px;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}

.bb-rail-hide:hover {
  color: var(--dsw-alias-label-primary);
}

/* Rail-level Expand/Collapse for every subfolder section in one rail. */
.bb-rail-fold-all {
  flex: 0 0 auto;
  min-width: 44px;
  padding: 0 2px;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  font-size: 10px;
  text-align: right;
  cursor: pointer;
}

.bb-rail-fold-all:hover {
  color: var(--dsw-alias-label-primary);
}

.bb-rail-resize {
  position: absolute;
  top: 0;
  bottom: 0;
  right: -14px;
  width: 14px;
  z-index: 5;
  cursor: col-resize;
  touch-action: none;
}

.bb-rail-resize::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 6px;
  width: 2px;
  border-radius: 2px;
  background: transparent;
}

.bb-rail-resize:hover::after,
.bb-rail-resize:active::after {
  background: var(--dsw-alias-brand-primary);
}

.bb-rail-resize-guide {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  border-radius: 2px;
  background: var(--dsw-alias-brand-primary);
  opacity: 0.6;
  pointer-events: none;
  z-index: 4;
}

.bb-hidden-run {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  flex: 0 0 28px;
  width: 28px;
  padding-top: 1px;
}

.bb-hidden-rail {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px dashed var(--dsw-alias-border-l2);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
}

.bb-hidden-rail:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

.bb-hidden-rail:disabled {
  cursor: default;
}

.bb-hidden-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  border-radius: 999px;
  background: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-label-primary-inverted);
  font-size: 9px;
  font-weight: 600;
  line-height: 1;
  flex: 0 0 auto;
}

.bb-hidden-rail .bb-hidden-count {
  position: absolute;
  top: -5px;
  right: -5px;
}

/* Proportional A/M/D strip at the bottom of a hidden rail's + chip. */
.bb-hidden-rail-diff {
  position: absolute;
  left: 3px;
  right: 3px;
  bottom: 2px;
  height: 3px;
  display: flex;
  gap: 1px;
  pointer-events: none;
}

.bb-hidden-rail-diff > span {
  height: 100%;
  min-width: 2px;
  border-radius: 999px;
}

.bb-section + .bb-section {
  margin-top: 10px;
}

.bb-section-head {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  padding: 0 2px 2px;
  font-size: 10.5px;
  font-weight: 600;
  color: var(--dsw-alias-label-tertiary);
}

.bb-section-fold {
  flex: 0 0 auto;
  width: 16px;
  height: 16px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
}

.bb-section-fold:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

.bb-section-fold:disabled {
  cursor: default;
}

.bb-section-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bb-section-count {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
  color: var(--dsw-alias-label-tertiary);
  font-weight: 500;
}

.bb-section-fold-cue {
  background: var(--dsw-alias-bg-layer-2);
}

.bb-diffcounts {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.bb-pin-columns {
  display: flex;
  align-items: flex-start;
  gap: 16px;
}

.bb-pin-column {
  flex: 0 0 190px;
  width: 190px;
  min-width: 0;
}

.bb-pins {
  display: flex;
  flex-direction: column;
}

/* Pins */
.bb-pin-unit {
  position: relative;
  display: flex;
  flex-direction: column;
}

.bb-pin-unit > .bb-pin,
.bb-pin-unit > .bb-symbols {
  transition: opacity 120ms ease;
}

/* A selected node stays crisp; everything else recedes but remains readable. */
.bb-pin-unit.bb-muted > .bb-pin,
.bb-pin-unit.bb-muted > .bb-symbols {
  opacity: 0.45;
}

.bb-pin-unit.bb-muted:hover > .bb-pin,
.bb-pin-unit.bb-muted:hover > .bb-symbols,
.bb-pin-unit.bb-muted:focus-within > .bb-pin,
.bb-pin-unit.bb-muted:focus-within > .bb-symbols {
  opacity: 0.9;
}

.bb-pin-unit.bb-dragging.bb-muted > .bb-pin,
.bb-pin-unit.bb-dragging.bb-muted > .bb-symbols {
  opacity: 1;
}

.bb-pin-unit.bb-dragging {
  opacity: 0.45;
}

.bb-pin-unit.bb-drop-before::before,
.bb-pin-unit.bb-drop-after::after {
  content: '';
  position: absolute;
  left: 2px;
  right: 2px;
  height: 2px;
  border-radius: 2px;
  background: var(--dsw-alias-brand-primary);
  z-index: 3;
  pointer-events: none;
}

.bb-pin-unit.bb-drop-before::before {
  top: -1px;
}

.bb-pin-unit.bb-drop-after::after {
  bottom: -1px;
}

.bb-pin {
  position: relative;
  display: flex;
  align-items: center;
  gap: 2px;
  width: 100%;
  height: 26px;
  padding: 0 2px 0 1px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.bb-caret {
  flex: 0 0 12px;
  width: 12px;
  align-self: stretch;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 3px;
  color: var(--dsw-alias-label-tertiary);
  opacity: 0.75;
  pointer-events: none;
  transition: background 120ms ease, color 120ms ease, opacity 120ms ease;
}

.bb-caret-toggle {
  pointer-events: auto;
}

.bb-caret svg {
  display: block;
  transition: transform 120ms ease;
}

.bb-pin:hover .bb-caret,
.bb-symbol:hover .bb-caret,
.bb-pin[data-bb-node-state="expanded"] .bb-caret,
.bb-symbol[data-bb-node-state="expanded"] .bb-caret {
  color: var(--dsw-alias-label-secondary);
  opacity: 1;
}

.bb-pin .bb-caret-toggle:hover,
.bb-symbol .bb-caret-toggle:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
  opacity: 1;
}

.bb-pin[data-bb-node-state="expanded"] .bb-caret svg,
.bb-symbol[data-bb-node-state="expanded"] .bb-caret svg {
  transform: rotate(90deg);
}

.bb-pin:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}

.bb-pin[aria-pressed="true"] {
  background: var(--dsw-alias-bg-layer-2);
}

.bb-pin[data-bb-active="true"] {
  box-shadow: inset 0 0 0 1px var(--dsw-alias-brand-primary);
}

.bb-pin[data-bb-focus-seed="true"] {
  background: var(--bb-focus-soft);
  box-shadow: inset 0 0 0 1.5px var(--bb-focus-accent);
}

.bb-pin[data-bb-focus-seed="true"] .bb-pin-label {
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
}

.bb-pin[data-bb-inspected="true"]:not([data-bb-focus-seed="true"]) {
  background: var(--dsw-alias-bg-layer-2);
  box-shadow: inset 0 0 0 1px var(--dsw-alias-brand-primary);
}

.bb-pin:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: -1px;
}

.bb-pin-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--dsw-alias-label-primary);
}

.bb-pin-orphan .bb-pin-label {
  color: var(--dsw-alias-label-tertiary);
}

.bb-pin[data-bb-diff="unchanged"] .bb-pin-label {
  color: var(--dsw-alias-label-tertiary);
}

.bb-pin[data-bb-diff="deleted"] .bb-pin-label {
  color: var(--dsw-alias-label-tertiary);
  text-decoration: line-through;
}

.bb-pin-slot {
  flex: 0 0 24px;
  width: 24px;
  margin-left: 6px;
  align-self: stretch;
  display: flex;
  align-items: center;
  justify-content: center;
}

.bb-pin-marker {
  box-sizing: border-box;
  border-width: 2px;
  border-radius: 20%;
  flex: 0 0 auto;
  transition:
    box-shadow 120ms ease,
    transform 120ms ease,
    border-color 120ms ease,
    background-color 120ms ease,
    opacity 120ms ease;
}

.bb-pin-orphan .bb-pin-marker {
  opacity: 0.7;
}

.bb-pin[data-bb-node-state="expanded"] .bb-pin-label {
  font-weight: 600;
}

/* Child symbols under an expanded pin */
.bb-symbols {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.bb-symbols-inline {
  position: relative;
  margin: 0 0 6px;
}

.bb-symbols-inline::before {
  content: '';
  position: absolute;
  left: 7px;
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--dsw-alias-border-l1);
}

.bb-symbol {
  position: relative;
  display: flex;
  align-items: center;
  gap: 2px;
  width: 100%;
  height: 22px;
  min-width: 0;
  padding: 0 2px 0 2px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: opacity 120ms ease, background 120ms ease;
}

.bb-symbols-inline .bb-symbol {
  padding-left: 13px;
}

.bb-symbols-inline .bb-symbol-member {
  padding-left: 32px;
}

.bb-symbols-inline .bb-symbol-member::before {
  content: '';
  position: absolute;
  left: 19px;
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--dsw-alias-border-l1);
  opacity: 0.7;
  pointer-events: none;
}

.bb-symbols-inline .bb-symbol-member + .bb-symbol-member::before {
  top: -1px;
}

.bb-symbols-inline .bb-symbol-member + .bb-symbol:not(.bb-symbol-member) {
  margin-top: 3px;
}

.bb-symbol:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}

.bb-symbol[aria-pressed="true"] {
  background: var(--dsw-alias-bg-layer-2);
}

.bb-symbol[data-bb-active="true"] {
  box-shadow: inset 0 0 0 1px var(--dsw-alias-brand-primary);
}

.bb-symbol[data-bb-focus-seed="true"] {
  background: var(--bb-focus-soft);
  box-shadow: inset 0 0 0 1.5px var(--bb-focus-accent);
}

.bb-symbol[data-bb-focus-seed="true"] .bb-symbol-name {
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
}

.bb-symbol[data-bb-inspected="true"]:not([data-bb-focus-seed="true"]) {
  background: var(--dsw-alias-bg-layer-2);
  box-shadow: inset 0 0 0 1px var(--dsw-alias-brand-primary);
}

.bb-symbol[data-bb-inspected="true"]:not([data-bb-focus-seed="true"]) .bb-symbol-name {
  color: var(--dsw-alias-label-primary);
}

.bb-symbol:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: -1px;
}

.bb-symbol[aria-pressed="true"] .bb-symbol-name {
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
}

.bb-symbol.bb-symbol-muted {
  opacity: 0.45;
}

.bb-symbol.bb-symbol-muted:hover,
.bb-symbol.bb-symbol-muted:focus-visible {
  opacity: 0.9;
}

.bb-symbol-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  color: var(--dsw-alias-label-secondary);
}

.bb-symbol[data-bb-diff="added"] .bb-symbol-name,
.bb-symbol[data-bb-diff="modified"] .bb-symbol-name {
  color: var(--dsw-alias-label-primary);
}

.bb-symbol[data-bb-diff="unchanged"] .bb-symbol-name {
  color: var(--dsw-alias-label-tertiary);
}

.bb-symbol[data-bb-node-state="expanded"] .bb-symbol-name {
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
}

.bb-symbol-member .bb-symbol-name {
  font-size: 11px;
}

.bb-symbol-slot {
  flex: 0 0 24px;
  width: 24px;
  margin-left: 6px;
  align-self: stretch;
  display: flex;
  align-items: center;
  justify-content: center;
}

.bb-symbol-marker {
  width: 8px;
  height: 8px;
  flex: 0 0 auto;
  box-sizing: border-box;
  border-width: 1.5px;
  border-style: solid;
  border-radius: 20%;
  transition:
    border-color 120ms ease,
    background-color 120ms ease,
    opacity 120ms ease;
}

.bb-symbol-more {
  padding: 2px 4px;
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary);
}

.bb-symbols-inline .bb-symbol-more {
  padding-left: 27px;
}

/* Wires */
.bb-wires {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 2;
  pointer-events: none;
  overflow: visible;
}

.bb-wire {
  fill: none;
  stroke-width: 1.4px;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.85;
}

.bb-wire-out { stroke: var(--bb-wire-out); }
.bb-wire-in { stroke: var(--bb-wire-in); }
.bb-wire-inferred {
  stroke-dasharray: 4 3;
  opacity: 0.7;
}
.bb-wire-count-label {
  fill: var(--dsw-alias-label-secondary);
  font-size: 9px;
  font-weight: 600;
  paint-order: stroke;
  stroke: var(--dsw-alias-bg-base);
  stroke-width: 2px;
  stroke-linejoin: round;
}

.bb-wire-dot-out { fill: var(--bb-wire-out); }
.bb-wire-dot-in { fill: var(--bb-wire-in); }
.bb-wire-dot-half-out { fill: var(--bb-wire-out); }
.bb-wire-dot-half-in { fill: var(--bb-wire-in); }
.bb-wire-dot-separator {
  stroke: var(--dsw-alias-bg-base);
  stroke-width: 1px;
}

/* Pin context menu */
.bb-menu {
  position: absolute;
  z-index: 30;
  min-width: 200px;
  max-width: 240px;
  padding: 4px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-3);
  box-shadow: 0 8px 24px var(--dsw-alias-bg-mask-3);
}

.bb-menu-item {
  display: flex;
  align-items: center;
  width: 100%;
  padding: 5px 8px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
}

.bb-menu-item:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
}

.bb-menu-item:disabled {
  opacity: 0.45;
  cursor: default;
}

.bb-menu-item:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: -1px;
}

.bb-menu-item-truncate {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 220px;
}

.bb-menu-sep {
  height: 1px;
  margin: 4px 2px;
  background: var(--dsw-alias-border-l1);
}

/* Active node bar */
.bb-activebar {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 6px 10px 7px;
  border-top: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
}

.bb-active-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.bb-active-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 0 1 auto;
  padding: 1px 4px 1px 2px;
  margin: -1px 0 -1px -2px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background 120ms ease;
}

.bb-active-title:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}

.bb-active-title:hover .bb-active-name {
  text-decoration: underline;
  text-underline-offset: 2px;
}

.bb-active-title:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: -1px;
}

.bb-active-marker {
  width: 12px;
  height: 12px;
  border-radius: 20%;
  border-width: 2px;
  border-style: solid;
  flex: 0 0 auto;
  box-sizing: border-box;
}

.bb-active-name {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  flex: 0 1 auto;
}

.bb-active-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
}

.bb-active-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
  font-size: 10.5px;
  color: var(--dsw-alias-label-secondary);
  font-variant-numeric: tabular-nums;
}

.bb-community {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.bb-community-btn {
  padding: 1px 5px;
  margin: -1px -5px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease;
}

.bb-community-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

.bb-community-btn.bb-community-isolated {
  background: var(--dsw-alias-bg-layer-2);
  border-color: var(--dsw-alias-border-l2);
  color: var(--dsw-alias-label-primary);
}

.bb-community-btn:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
}

.bb-degree-out { color: var(--bb-wire-out); }
.bb-degree-in { color: var(--bb-wire-in); }

.bb-dot {
  width: 8px;
  height: 8px;
  border-radius: 2px;
  flex-shrink: 0;
}

.bb-wire-count {
  color: var(--dsw-alias-label-tertiary);
}

.bb-active-file {
  color: var(--dsw-alias-label-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 160px;
}

.bb-actionrow {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.bb-actionrow-gap {
  flex: 1 1 auto;
  min-width: 4px;
}

/* Status bar */
.bb-statusbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 10px;
  min-height: 28px;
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
  gap: 9px;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
}

.bb-status-group > span {
  flex: 0 0 auto;
}

.bb-sync {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-weight: 500;
}

.bb-sync-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  flex: 0 0 auto;
}

.bb-sync-ok { color: var(--dsw-alias-state-success-primary); }
.bb-sync-warn { color: var(--dsw-alias-state-warn-primary); }
.bb-sync-err { color: var(--dsw-alias-state-error-primary); }
.bb-sync-idle { color: var(--dsw-alias-label-tertiary); }

.bb-zoom {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
}

.bb-zoom-value {
  min-width: 42px;
  height: 20px;
  padding: 0 4px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-family: inherit;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

.bb-zoom-value:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

.bb-zoom-value:disabled {
  opacity: 0.5;
  cursor: default;
}

.bb-zoom-fit {
  margin-left: 4px;
  height: 20px;
}

/* Spinner */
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

/* Graph search trigger & floating overlay */
.bb-search-trigger {
  width: 24px;
  height: 24px;
}

.bb-search-trigger-active {
  background: var(--bb-search-soft);
  border-color: var(--bb-search-border);
  color: var(--dsw-alias-label-primary);
}

.bb-search-overlay {
  position: absolute;
  top: 8px;
  left: 10px;
  right: 10px;
  z-index: 25;
  display: flex;
  justify-content: center;
  pointer-events: none;
}

.bb-search-card,
.bb-search-pill {
  pointer-events: auto;
  width: 100%;
  max-width: 420px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-3);
  box-shadow: 0 8px 24px var(--dsw-alias-bg-mask-3);
}

.bb-search-pill {
  position: relative;
  display: flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  padding: 0 5px 0 8px;
  max-width: 340px;
}

.bb-sr-input {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
  opacity: 0;
  pointer-events: none;
}

.bb-search-pill-trigger {
  flex: 1 1 auto;
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: text;
}

.bb-search-slash {
  flex: 0 0 auto;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  font-weight: 700;
  color: var(--bb-search-accent);
}

.bb-search-pill-kind {
  flex: 0 0 auto;
  padding: 0 4px;
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2);
  border: 1px solid var(--dsw-alias-border-l1);
  color: var(--dsw-alias-label-secondary);
  font-size: 9.5px;
  font-weight: 600;
  line-height: 15px;
}

.bb-search-pill-query {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}

.bb-search-outside-pill {
  flex: 0 0 auto;
  height: 18px;
  padding: 0 5px;
  border: 1px solid var(--bb-focus-border);
  border-radius: 999px;
  background: var(--bb-focus-soft);
  color: var(--bb-focus-accent);
  font: inherit;
  font-size: 10px;
  font-weight: 600;
  line-height: 16px;
  cursor: pointer;
}

.bb-search-outside-pill:hover {
  background: var(--bb-focus-soft-strong);
}

.bb-search-card {
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.bb-search-input-row {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 5px 6px 5px 9px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
}

.bb-search-icon {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  color: var(--dsw-alias-label-tertiary);
}

.bb-search-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 22px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12.5px;
  outline: none;
  user-select: text;
}

.bb-search-input::placeholder {
  color: var(--dsw-alias-label-tertiary);
}

.bb-search-count {
  flex: 0 0 auto;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-secondary);
  padding: 0 2px;
}

.bb-search-count-empty {
  color: var(--dsw-alias-state-warn-primary);
}

.bb-search-nav {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  flex: 0 0 auto;
}

.bb-search-stepbtn,
.bb-search-closebtn {
  width: 20px;
  height: 20px;
  font-size: 14px;
}

.bb-search-filters {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 7px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  flex-wrap: wrap;
}

.bb-search-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 19px;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 10.5px;
  font-weight: 500;
  cursor: pointer;
}

.bb-search-chip:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

.bb-search-chip-active {
  background: var(--dsw-alias-bg-layer-3);
  border-color: var(--dsw-alias-border-l2);
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
}

.bb-search-chip-count {
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-tertiary);
}

.bb-search-chip-active .bb-search-chip-count {
  color: var(--dsw-alias-label-secondary);
}

.bb-search-focus-tag {
  margin-left: auto;
  padding: 0 6px;
  border-radius: 999px;
  border: 1px solid var(--bb-focus-border);
  background: var(--bb-focus-soft);
  color: var(--bb-focus-accent);
  font-size: 10px;
  font-weight: 600;
  line-height: 17px;
}

.bb-search-outside-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 8px;
  border-bottom: 1px solid var(--bb-focus-border);
  background: var(--bb-focus-soft);
  font-size: 10.5px;
  color: var(--dsw-alias-label-secondary);
}

.bb-search-outside-btn {
  flex: 0 0 auto;
  padding: 1px 6px;
  border: 1px solid var(--bb-focus-border);
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-3);
  color: var(--bb-focus-accent);
  font: inherit;
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
}

.bb-search-outside-btn:hover {
  background: var(--bb-focus-soft-strong);
}

.bb-search-empty-hint,
.bb-search-empty {
  padding: 7px 9px;
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary);
}

.bb-search-empty-hint code {
  padding: 0 3px;
  border-radius: 3px;
  background: var(--dsw-alias-bg-layer-2);
  border: 1px solid var(--dsw-alias-border-l1);
  color: var(--dsw-alias-label-secondary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10px;
}

.bb-search-list {
  max-height: 232px;
  overflow-y: auto;
  padding: 3px;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.bb-search-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 26px;
  padding: 3px 6px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.bb-search-row:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}

.bb-search-row-active {
  background: var(--bb-search-soft);
  box-shadow: inset 0 0 0 1px var(--bb-search-border);
}

.bb-search-row-active:hover {
  background: var(--bb-search-soft);
}

.bb-search-glyph {
  flex: 0 0 24px;
  width: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.bb-search-glyph-folder {
  color: var(--dsw-alias-label-secondary);
}

.bb-search-pin-dot {
  width: 10px;
  height: 10px;
  border-width: 2px;
  border-radius: 20%;
  box-sizing: border-box;
}

.bb-search-kind-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 15px;
  padding: 0 3px;
  border-radius: 3px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 9px;
  font-weight: 600;
  line-height: 1;
  text-transform: lowercase;
}

.bb-search-row-main {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: 6px;
  overflow: hidden;
}

.bb-search-primary {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsw-alias-label-primary);
}

.bb-search-primary-folder {
  font-weight: 600;
}

.bb-search-folder-slash {
  color: var(--dsw-alias-label-tertiary);
  font-weight: 400;
}

.bb-search-deleted {
  color: var(--dsw-alias-label-tertiary);
  text-decoration: line-through;
}

.bb-search-symbol-owner {
  color: var(--dsw-alias-label-tertiary);
}

.bb-search-secondary {
  flex: 1 2 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary);
}

.bb-search-row-meta {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.bb-search-sel-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-brand-primary);
}

.bb-search-diff-tag {
  font-size: 9.5px;
  font-weight: 700;
  line-height: 1;
}

.bb-search-peek-hint {
  display: inline-flex;
  align-items: center;
  color: var(--dsw-alias-label-tertiary);
  opacity: 0.75;
}

.bb-search-truncated {
  padding: 4px 8px;
  font-size: 10px;
  color: var(--dsw-alias-label-tertiary);
  text-align: center;
}

.bb-search-footer {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px;
  border-top: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  font-size: 10px;
  color: var(--dsw-alias-label-tertiary);
}

/* Search highlights & ephemeral peek cues on the canvas */
.bb-search-mark {
  background: var(--bb-search-mark);
  color: inherit;
  border-radius: 2px;
  padding: 0 1px;
}

.bb-search-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 15px;
  height: 14px;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--bb-search-soft);
  border: 1px solid var(--bb-search-border);
  color: var(--dsw-alias-label-primary);
  font-size: 9px;
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  flex: 0 0 auto;
}

.bb-hidden-rail .bb-hidden-search-count {
  position: absolute;
  top: -5px;
  left: -5px;
  min-width: 14px;
  padding: 0 3px;
}

.bb-hidden-rail[data-bb-search-match="true"] {
  background: var(--bb-search-soft);
  border-color: var(--bb-search-border);
}

.bb-peek-tag {
  flex: 0 0 auto;
  padding: 0 4px;
  border-radius: 4px;
  border: 1px dashed var(--bb-search-border);
  background: var(--bb-search-soft);
  color: var(--dsw-alias-label-secondary);
  font-size: 9px;
  font-weight: 600;
  line-height: 14px;
  text-transform: lowercase;
}

.bb-rail[data-bb-search-peek="true"] {
  border-radius: 7px;
  box-shadow: 0 0 0 1px var(--bb-search-peek-border);
  background: rgba(234, 179, 8, 0.03);
}

.bb-rail-head[data-bb-search-match="true"] {
  border-radius: 4px;
  background: var(--bb-search-soft);
}

.bb-rail-head[data-bb-search-current="true"] {
  border-radius: 4px;
  background: var(--bb-search-soft);
  outline: 1.5px solid var(--bb-search-accent);
  outline-offset: 1px;
}

.bb-section[data-bb-search-peek="true"] {
  padding-left: 4px;
  margin-left: -4px;
  border-left: 1.5px dashed var(--bb-search-peek-border);
}

.bb-section-head[data-bb-search-match="true"] {
  border-radius: 4px;
  background: var(--bb-search-soft);
}

.bb-section-head[data-bb-search-current="true"] {
  border-radius: 4px;
  background: var(--bb-search-soft);
  outline: 1.5px solid var(--bb-search-accent);
  outline-offset: -1px;
}

.bb-pin-unit[data-bb-search-peek="true"] {
  border-radius: 5px;
  background: rgba(234, 179, 8, 0.04);
  box-shadow: inset 0 0 0 1px var(--bb-search-peek-border);
}

.bb-pin[data-bb-search-match="true"]:not([aria-pressed="true"]):not([data-bb-focus-seed="true"]) {
  background: var(--bb-search-soft);
}

.bb-pin[data-bb-search-current="true"] {
  outline: 1.5px solid var(--bb-search-accent);
  outline-offset: -1px;
}

.bb-symbol[data-bb-search-match="true"]:not([aria-pressed="true"]):not([data-bb-focus-seed="true"]) {
  background: var(--bb-search-soft);
}

.bb-symbol[data-bb-search-peek="true"] {
  box-shadow: inset 0 0 0 1px var(--bb-search-peek-border);
}

.bb-symbol[data-bb-search-current="true"] {
  outline: 1.5px solid var(--bb-search-accent);
  outline-offset: -1px;
}

/* Arrival pulse when centering an active pin/symbol or focus seed */
@keyframes bb-center-pulse-a {
  0% {
    opacity: 0.95;
    inset: -1px;
  }
  100% {
    opacity: 0;
    inset: -6px;
  }
}

@keyframes bb-center-pulse-b {
  0% {
    opacity: 0.95;
    inset: -1px;
  }
  100% {
    opacity: 0;
    inset: -6px;
  }
}

.bb-pin[data-bb-center-pulse]::after,
.bb-symbol[data-bb-center-pulse]::after {
  content: '';
  position: absolute;
  inset: -1px;
  border-radius: 7px;
  border: 2px solid var(--dsw-alias-brand-primary);
  pointer-events: none;
  z-index: 4;
}

.bb-pin[data-bb-center-pulse="a"]::after,
.bb-symbol[data-bb-center-pulse="a"]::after {
  animation: bb-center-pulse-a 650ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
}

.bb-pin[data-bb-center-pulse="b"]::after,
.bb-symbol[data-bb-center-pulse="b"]::after {
  animation: bb-center-pulse-b 650ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
}

.bb-pin[data-bb-focus-seed="true"][data-bb-center-pulse]::after,
.bb-symbol[data-bb-focus-seed="true"][data-bb-center-pulse]::after {
  border-color: var(--bb-focus-accent);
}

@media (prefers-reduced-motion: reduce) {
  @keyframes bb-center-pulse-a {
    0% {
      opacity: 0.95;
      inset: -1px;
    }
    100% {
      opacity: 0;
      inset: -1px;
    }
  }

  @keyframes bb-center-pulse-b {
    0% {
      opacity: 0.95;
      inset: -1px;
    }
    100% {
      opacity: 0;
      inset: -1px;
    }
  }
}

/* Bottom-right floating community legend & lens controls */
.bb-legend-dock {
  position: absolute;
  right: 14px;
  bottom: 12px;
  z-index: 24;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  max-width: calc(100% - 28px);
  max-height: calc(100% - 24px);
  pointer-events: none;
}

.bb-legend-pill {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  height: 28px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-3);
  box-shadow: 0 4px 14px var(--dsw-alias-bg-mask-3);
  overflow: hidden;
  max-width: 240px;
}

.bb-legend-pill.bb-legend-pill-isolated {
  border-color: var(--dsw-alias-brand-primary);
}

.bb-legend-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 100%;
  padding: 0 10px;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  min-width: 0;
}

.bb-legend-trigger:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}

.bb-legend-trigger:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: -2px;
}

.bb-legend-trigger-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 132px;
}

.bb-legend-pill-dots {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: 0 0 auto;
}

.bb-legend-pill-dot {
  width: 7px;
  height: 7px;
  border-radius: 2px;
  border-width: 1.5px;
  border-style: solid;
  box-sizing: border-box;
}

.bb-legend-pill-gradient {
  width: 22px;
  height: 6px;
  border-radius: 999px;
  flex: 0 0 auto;
}

.bb-legend-chevron {
  color: var(--dsw-alias-label-tertiary);
  flex: 0 0 auto;
  transition: transform 120ms ease;
}

.bb-legend-chevron.bb-legend-chevron-open {
  transform: rotate(180deg);
}

.bb-legend-pill-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 100%;
  padding: 0;
  border: 0;
  border-left: 1px solid var(--dsw-alias-border-l1);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-family: inherit;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
  flex: 0 0 auto;
}

.bb-legend-pill-clear:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

.bb-legend-popover {
  pointer-events: auto;
  width: 264px;
  max-width: 100%;
  max-height: min(420px, calc(100% - 34px));
  display: flex;
  flex-direction: column;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-3);
  box-shadow: 0 8px 24px var(--dsw-alias-bg-mask-3);
  overflow: hidden;
}

.bb-legend-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 7px 8px 6px 10px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  flex: 0 0 auto;
}

.bb-legend-head-left {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
}

.bb-legend-title {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
  flex: 0 0 auto;
}

.bb-legend-meta {
  font-size: 10px;
  color: var(--dsw-alias-label-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.bb-legend-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-family: inherit;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
  flex: 0 0 auto;
}

.bb-legend-close:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

.bb-legend-lenses {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 2px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  flex: 0 0 auto;
}

.bb-legend-lens-btn {
  height: 22px;
  padding: 0 4px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-family: inherit;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.bb-legend-lens-btn:hover:not(:disabled):not(.bb-legend-lens-active) {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

.bb-legend-lens-btn.bb-legend-lens-active {
  background: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-label-primary-inverted);
}

.bb-legend-lens-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.bb-legend-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  flex: 0 0 auto;
}

.bb-legend-presets {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.bb-legend-chip {
  height: 20px;
  padding: 0 6px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary);
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 500;
  cursor: pointer;
}

.bb-legend-chip:hover:not(.bb-legend-chip-active) {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

.bb-legend-chip.bb-legend-chip-active {
  border-color: var(--dsw-alias-brand-primary);
  background: var(--dsw-alias-bg-layer-3);
  color: var(--dsw-alias-label-primary);
}

.bb-legend-stepper {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
}

.bb-legend-step-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
}

.bb-legend-step-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
}

.bb-legend-step-btn:disabled {
  opacity: 0.38;
  cursor: default;
}

.bb-legend-step-value {
  min-width: 34px;
  text-align: center;
  font-size: 10.5px;
  color: var(--dsw-alias-label-secondary);
  font-variant-numeric: tabular-nums;
}

.bb-legend-recency-controls {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  flex: 0 0 auto;
}

.bb-legend-heatmap-scale {
  display: flex;
  align-items: center;
  gap: 6px;
}

.bb-legend-scale-label {
  font-size: 10px;
  color: var(--dsw-alias-label-tertiary);
  flex: 0 0 auto;
}

.bb-legend-heatmap-bar {
  flex: 1 1 auto;
  height: 6px;
  border-radius: 999px;
}

.bb-legend-frames-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.bb-legend-frames-label {
  font-size: 10.5px;
  color: var(--dsw-alias-label-secondary);
}

.bb-legend-frames {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.bb-legend-frame-btn {
  min-width: 22px;
  padding: 0 4px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.bb-legend-status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 10.5px;
  color: var(--dsw-alias-label-secondary);
}

.bb-legend-status > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bb-legend-status-err {
  color: var(--dsw-alias-state-error-primary);
}

.bb-legend-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 4px;
  overflow-y: auto;
  min-height: 0;
  flex: 1 1 auto;
}

.bb-legend-row {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  padding: 4px 6px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 11.5px;
  text-align: left;
  cursor: pointer;
}

.bb-legend-row:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}

.bb-legend-row.bb-legend-row-isolated {
  background: var(--dsw-alias-bg-layer-2);
  border-color: var(--dsw-alias-border-l2);
  font-weight: 500;
}

.bb-legend-row.bb-legend-row-dimmed {
  color: var(--dsw-alias-label-tertiary);
}

.bb-legend-row:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: -1px;
}

.bb-legend-swatch {
  width: 10px;
  height: 10px;
  border-width: 2px;
  border-radius: 20%;
  box-sizing: border-box;
  flex: 0 0 auto;
  transition: border-color 120ms ease, background-color 120ms ease;
}

.bb-legend-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bb-legend-count {
  flex: 0 0 auto;
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
}

.bb-legend-empty {
  padding: 12px 10px;
  font-size: 11px;
  line-height: 1.45;
  color: var(--dsw-alias-label-tertiary);
  text-align: center;
}

.bb-legend-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 9px;
  border-top: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
  flex: 0 0 auto;
}

.bb-legend-link {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-brand-primary);
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 500;
  cursor: pointer;
  flex: 0 0 auto;
}

.bb-legend-link:hover {
  text-decoration: underline;
}

.bb-legend-pill.bb-legend-pill-stale {
  border-color: var(--dsw-alias-state-warn-primary);
}

.bb-legend-stale-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--dsw-alias-state-warn-primary);
  flex: 0 0 auto;
}

.bb-legend-custom-section {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 5px 8px 6px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  flex: 0 0 auto;
}

.bb-legend-custom-heading {
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--dsw-alias-label-tertiary);
}

.bb-legend-custom-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  max-height: 76px;
  overflow-y: auto;
}

.bb-legend-custom-chip {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  height: 22px;
  border-radius: 5px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  overflow: hidden;
}

.bb-legend-custom-chip.bb-legend-custom-chip-active {
  border-color: var(--dsw-alias-brand-primary);
  background: var(--dsw-alias-brand-primary);
}

.bb-legend-custom-select {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 100%;
  padding: 0 6px;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-family: inherit;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  min-width: 0;
}

.bb-legend-custom-select:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

.bb-legend-custom-chip-active .bb-legend-custom-select {
  color: var(--dsw-alias-label-primary-inverted);
}

.bb-legend-custom-chip-active .bb-legend-custom-select:hover {
  background: transparent;
  color: var(--dsw-alias-label-primary-inverted);
}

.bb-legend-custom-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 150px;
}

.bb-legend-custom-del {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 100%;
  padding: 0;
  border: 0;
  border-left: 1px solid var(--dsw-alias-border-l1);
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font-family: inherit;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  flex: 0 0 auto;
}

.bb-legend-custom-del:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

.bb-legend-custom-chip-active .bb-legend-custom-del {
  border-left-color: rgba(255, 255, 255, 0.22);
  color: var(--dsw-alias-label-primary-inverted);
  opacity: 0.85;
}

.bb-legend-custom-chip-active .bb-legend-custom-del:hover {
  background: rgba(0, 0, 0, 0.14);
  opacity: 1;
}

.bb-legend-custom-bar {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  flex: 0 0 auto;
}

.bb-legend-custom-status-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.bb-legend-custom-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  font-size: 10.5px;
  font-weight: 500;
  color: var(--dsw-alias-state-success-primary);
  overflow: hidden;
}

.bb-legend-custom-status > span:last-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bb-legend-custom-status.bb-legend-custom-status-stale {
  color: var(--dsw-alias-state-warn-primary);
}

.bb-legend-refresh-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 7px;
  border-radius: 4px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 500;
  cursor: pointer;
  flex: 0 0 auto;
}

.bb-legend-refresh-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  border-color: var(--dsw-alias-border-l2);
}

.bb-legend-refresh-btn.bb-legend-refresh-btn-stale {
  border-color: var(--dsw-alias-state-warn-primary);
  color: var(--dsw-alias-state-warn-primary);
}

.bb-legend-refresh-btn:disabled {
  opacity: 0.6;
  cursor: default;
}

.bb-legend-custom-prompt {
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
`;
