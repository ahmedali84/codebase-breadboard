/**
 * Semantic theme variables (`--bb-*`) consumed by `BREADBOARD_STYLES`, plus
 * host-specific theme bridges for DSH (`bb-theme-dsh`) and MCP Apps
 * (`bb-theme-mcp`).
 */
export const BREADBOARD_THEME_STYLES = `
/* Neutral light defaults (also used if a host omits CSS variables) */
.bb-root {
  --bb-bg-base: #ffffff;
  --bb-bg-layer-1: #f8fafc;
  --bb-bg-layer-2: #f1f5f9;
  --bb-bg-layer-3: #ffffff;
  --bb-bg-mask: rgba(15, 23, 42, 0.16);
  --bb-border-l1: #e2e8f0;
  --bb-border-l2: #cbd5e1;
  --bb-label-primary: #0f172a;
  --bb-label-secondary: #475569;
  --bb-label-tertiary: #64748b;
  --bb-label-inverted: #ffffff;
  --bb-brand-primary: #2563eb;
  --bb-interactive-hover: rgba(15, 23, 42, 0.06);
  --bb-button-fill: #f8fafc;
  --bb-state-success: #16a34a;
  --bb-state-warn: #d97706;
  --bb-state-error: #dc2626;
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) .bb-root {
    --bb-bg-base: #0f141c;
    --bb-bg-layer-1: #161d27;
    --bb-bg-layer-2: #1e2736;
    --bb-bg-layer-3: #242f40;
    --bb-bg-mask: rgba(0, 0, 0, 0.45);
    --bb-border-l1: #2a3547;
    --bb-border-l2: #3a4860;
    --bb-label-primary: #e2e8f0;
    --bb-label-secondary: #94a3b8;
    --bb-label-tertiary: #64748b;
    --bb-label-inverted: #ffffff;
    --bb-brand-primary: #3b82f6;
    --bb-interactive-hover: rgba(255, 255, 255, 0.08);
    --bb-button-fill: #1e2736;
    --bb-state-success: #22c55e;
    --bb-state-warn: #f59e0b;
    --bb-state-error: #ef4444;
  }
}

[data-theme="dark"] .bb-root,
.bb-root[data-theme="dark"] {
  --bb-bg-base: #0f141c;
  --bb-bg-layer-1: #161d27;
  --bb-bg-layer-2: #1e2736;
  --bb-bg-layer-3: #242f40;
  --bb-bg-mask: rgba(0, 0, 0, 0.45);
  --bb-border-l1: #2a3547;
  --bb-border-l2: #3a4860;
  --bb-label-primary: #e2e8f0;
  --bb-label-secondary: #94a3b8;
  --bb-label-tertiary: #64748b;
  --bb-label-inverted: #ffffff;
  --bb-brand-primary: #3b82f6;
  --bb-interactive-hover: rgba(255, 255, 255, 0.08);
  --bb-button-fill: #1e2736;
  --bb-state-success: #22c55e;
  --bb-state-warn: #f59e0b;
  --bb-state-error: #ef4444;
}

/* DSH host theme bridge: maps 1:1 to DSH's injected --dsw-alias-* tokens */
.bb-root.bb-theme-dsh {
  --bb-bg-base: var(--dsw-alias-bg-base);
  --bb-bg-layer-1: var(--dsw-alias-bg-layer-1);
  --bb-bg-layer-2: var(--dsw-alias-bg-layer-2);
  --bb-bg-layer-3: var(--dsw-alias-bg-layer-3);
  --bb-bg-mask: var(--dsw-alias-bg-mask-3);
  --bb-border-l1: var(--dsw-alias-border-l1);
  --bb-border-l2: var(--dsw-alias-border-l2);
  --bb-label-primary: var(--dsw-alias-label-primary);
  --bb-label-secondary: var(--dsw-alias-label-secondary);
  --bb-label-tertiary: var(--dsw-alias-label-tertiary);
  --bb-label-inverted: var(--dsw-alias-label-primary-inverted);
  --bb-brand-primary: var(--dsw-alias-brand-primary);
  --bb-interactive-hover: var(--dsw-alias-interactive-bg-hover);
  --bb-button-fill: var(--dsw-alias-button-tool-bar-fill);
  --bb-state-success: var(--dsw-alias-state-success-primary);
  --bb-state-warn: var(--dsw-alias-state-warn-primary);
  --bb-state-error: var(--dsw-alias-state-error-primary);
}

/* MCP Apps host theme bridge: maps standard SEP-1865 --color-* variables */
.bb-root.bb-theme-mcp {
  --bb-bg-base: var(--color-background-primary, #ffffff);
  --bb-bg-layer-1: var(--color-background-secondary, #f8fafc);
  --bb-bg-layer-2: var(--color-background-tertiary, var(--color-background-secondary, #f1f5f9));
  --bb-bg-layer-3: var(--color-background-primary, #ffffff);
  --bb-bg-mask: rgba(15, 23, 42, 0.22);
  --bb-border-l1: var(--color-border-primary, #e2e8f0);
  --bb-border-l2: var(--color-border-secondary, var(--color-border-primary, #cbd5e1));
  --bb-label-primary: var(--color-text-primary, #0f172a);
  --bb-label-secondary: var(--color-text-secondary, #475569);
  --bb-label-tertiary: var(--color-text-tertiary, var(--color-text-secondary, #64748b));
  --bb-label-inverted: var(--color-text-inverse, #ffffff);
  --bb-brand-primary: var(--color-ring-primary, var(--color-text-info, #2563eb));
  --bb-interactive-hover: color-mix(in srgb, var(--color-text-primary, #0f172a) 8%, transparent);
  --bb-button-fill: var(--color-background-secondary, #f8fafc);
  --bb-state-success: var(--color-text-success, #16a34a);
  --bb-state-warn: var(--color-text-warning, #d97706);
  --bb-state-error: var(--color-text-danger, #dc2626);
  font-family: var(--font-sans, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
}

[data-theme="dark"] .bb-root.bb-theme-mcp,
.bb-root.bb-theme-mcp[data-theme="dark"] {
  --bb-bg-base: var(--color-background-primary, #0f141c);
  --bb-bg-layer-1: var(--color-background-secondary, #161d27);
  --bb-bg-layer-2: var(--color-background-tertiary, var(--color-background-secondary, #1e2736));
  --bb-bg-layer-3: var(--color-background-secondary, #1e2736);
  --bb-bg-mask: rgba(0, 0, 0, 0.48);
  --bb-border-l1: var(--color-border-primary, #2a3547);
  --bb-border-l2: var(--color-border-secondary, var(--color-border-primary, #3a4860));
  --bb-label-primary: var(--color-text-primary, #e2e8f0);
  --bb-label-secondary: var(--color-text-secondary, #94a3b8);
  --bb-label-tertiary: var(--color-text-tertiary, var(--color-text-secondary, #64748b));
  --bb-label-inverted: var(--color-text-inverse, #ffffff);
  --bb-brand-primary: var(--color-ring-primary, var(--color-text-info, #3b82f6));
  --bb-interactive-hover: color-mix(in srgb, var(--color-text-primary, #e2e8f0) 10%, transparent);
  --bb-button-fill: var(--color-background-tertiary, var(--color-background-secondary, #1e2736));
  --bb-state-success: var(--color-text-success, #22c55e);
  --bb-state-warn: var(--color-text-warning, #f59e0b);
  --bb-state-error: var(--color-text-danger, #ef4444);
}
`;
