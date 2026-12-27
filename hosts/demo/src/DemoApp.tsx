import React from 'react';
import {
  BreadboardApp,
  copyToClipboard,
  type BreadboardHost,
} from '@breadboard/ui';
import { createDemoController, type DemoController } from './demo-rpc.js';
import { DEMO_SHELL_STYLES } from './demo-styles.js';
import type { DemoSnapshot } from './snapshot-types.js';

type DemoTheme = 'light' | 'dark';
type ActivePopover = 'tips' | 'install' | null;

const THEME_STORAGE_KEY = 'bb-demo-theme:v1';

function resolveInitialTheme(): DemoTheme {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return 'dark';
}

const INSTALL_COMMANDS = [
  {
    id: 'cbm',
    label: '1. Install codebase-memory-mcp (CBM)',
    command: 'curl -fsSL https://raw.githubusercontent.com/DeusData/codebase-memory-mcp/main/install.sh | bash -s -- --skip-config',
  },
  {
    id: 'dsh',
    label: '2a. DeepSeek Harness (DSH >= 0.2.2-rc.1)',
    command: 'dsh plugin --profile web add dsh-breadboard-graph',
  },
  {
    id: 'opencode',
    label: '2b. OpenCode Desktop (Rune >= 2.6.4)',
    command: 'opencode plugin add opencode-breadboard',
  },
] as const;

export interface DemoAppProps {
  readonly initialSnapshot?: DemoSnapshot | null;
}

export function DemoApp({ initialSnapshot = null }: DemoAppProps) {
  const [snapshot, setSnapshot] = React.useState<DemoSnapshot | null>(initialSnapshot);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [loadNonce, setLoadNonce] = React.useState<number>(0);
  const [theme, setTheme] = React.useState<DemoTheme>(resolveInitialTheme);
  const [popover, setPopover] = React.useState<ActivePopover>(null);
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const [resetKey, setResetKey] = React.useState<number>(0);

  const popoverRef = React.useRef<HTMLDivElement | null>(null);
  const headerRef = React.useRef<HTMLElement | null>(null);

  React.useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  React.useEffect(() => {
    if (initialSnapshot && loadNonce === 0) return;
    let cancelled = false;
    setLoadError(null);

    fetch('./snapshot.json')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status} while loading demo snapshot`);
        return res.json() as Promise<DemoSnapshot>;
      })
      .then((data) => {
        if (!cancelled) setSnapshot(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : String(err));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [initialSnapshot, loadNonce]);

  const controller = React.useMemo<DemoController | null>(
    () => (snapshot ? createDemoController(snapshot, { refreshDelayMs: 600 }) : null),
    [snapshot],
  );

  React.useEffect(() => {
    return () => controller?.dispose();
  }, [controller]);

  React.useEffect(() => {
    if (!popover) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (headerRef.current?.contains(target)) return;
      setPopover(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setPopover(null);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [popover]);

  React.useEffect(() => {
    if (!copiedId) return;
    const timer = window.setTimeout(() => setCopiedId(null), 1600);
    return () => window.clearTimeout(timer);
  }, [copiedId]);

  const host = React.useMemo<BreadboardHost | null>(() => {
    if (!snapshot || !controller) return null;
    return {
      rpc: controller.rpc,
      workspacePath: snapshot.workspacePath,
      visible: true,
      openFile: (filePath, options) => {
        const url = controller.openFileUrl(filePath, options?.line);
        // `window.open(..., 'noopener,noreferrer')` intentionally returns `null`
        // per the HTML spec even when the new tab opens cleanly.
        window.open(url, '_blank', 'noopener,noreferrer');
        return { opened: true };
      },
      sendPrompt: (text) => controller.sendPrompt(text),
      copyText: copyToClipboard,
    };
  }, [snapshot, controller]);

  const handleToggleTheme = React.useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const handleReset = React.useCallback(() => {
    controller?.resetAll();
    setPopover(null);
    setResetKey((value) => value + 1);
  }, [controller]);

  const handleCopyCommand = React.useCallback(async (id: string, command: string) => {
    const ok = await copyToClipboard(command);
    if (ok) setCopiedId(id);
  }, []);

  const repoUrl = snapshot?.repoUrl ?? 'https://github.com/ahmedali84/codebase-breadboard';

  return (
    <div className="bbd-shell" data-theme={theme}>
      <style>{DEMO_SHELL_STYLES}</style>

      <header className="bbd-header" ref={headerRef}>
        <div className="bbd-brand">
          <a
            className="bbd-title"
            href={repoUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="View codebase-breadboard on GitHub"
          >
            Codebase Breadboard
          </a>
          <span className="bbd-pill">Live Demo</span>
        </div>

        <div className="bbd-actions">
          <button
            type="button"
            className="bbd-btn bbd-btn-icon"
            aria-expanded={popover === 'tips'}
            aria-haspopup="dialog"
            title="Quick tips & shortcuts"
            onClick={() => setPopover((prev) => (prev === 'tips' ? null : 'tips'))}
          >
            <span>?</span>
            <span className="bbd-btn-label">Tips</span>
          </button>

          <button
            type="button"
            className="bbd-btn bbd-btn-icon"
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            onClick={handleToggleTheme}
          >
            <span>{theme === 'dark' ? '☀' : '☾'}</span>
            <span className="bbd-btn-label">{theme === 'dark' ? 'Light' : 'Dark'}</span>
          </button>

          <button
            type="button"
            className="bbd-btn"
            title="Reset saved canvas layout and custom schemes"
            onClick={handleReset}
            disabled={!controller}
          >
            Reset
          </button>

          <button
            type="button"
            className="bbd-btn bbd-btn-primary"
            aria-expanded={popover === 'install'}
            aria-haspopup="dialog"
            onClick={() => setPopover((prev) => (prev === 'install' ? null : 'install'))}
          >
            Install
          </button>
        </div>
      </header>

      {popover === 'tips' ? (
        <div className="bbd-popover" role="dialog" aria-label="Quick tips" ref={popoverRef}>
          <div className="bbd-popover-head">
            <span className="bbd-popover-title">Things to try in this demo</span>
            <button
              type="button"
              className="bbd-popover-close"
              aria-label="Close tips"
              onClick={() => setPopover(null)}
            >
              ×
            </button>
          </div>
          <ul className="bbd-tips-list">
            <li>
              <strong>Jumper wires:</strong> Click any file pin for outgoing (cyan) and incoming
              (amber) dependencies. Hold <kbd>Ctrl</kbd>/<kbd>⌘</kbd> to multi-select.
            </li>
            <li>
              <strong>Symbol-level links:</strong> Double-click a file pin (or its caret) to expand
              declarations inline and trace symbol-to-symbol wires.
            </li>
            <li>
              <strong>Focus mode:</strong> Select a file or symbol and click <strong>Focus</strong>{' '}
              to isolate its neighborhood, then walk callers hop-by-hop. Press <kbd>Esc</kbd> to
              exit.
            </li>
            <li>
              <strong>Communities:</strong> Open the bottom-right <strong>Legend</strong> to switch
              lenses (Leiden <code>γ</code>, Role, Recency) or try the pre-loaded{' '}
              <strong>Custom schemes</strong> — <em>Harness Boundaries</em> is intentionally stale
              so you can test 1-click <strong>Refresh</strong>.
            </li>
            <li>
              <strong>Diff mode:</strong> Switch <strong>Map → Diff</strong> to compare the
              simulated <em>Working tree</em>, <em>Last commit</em>, or any{' '}
              <em>Custom range…</em> across real commits.
            </li>
            <li>
              <strong>Graph search:</strong> Click the canvas and press <kbd>/</kbd> (or{' '}
              <kbd>Ctrl+F</kbd>). Prefix with <code>@</code> for symbols, press <kbd>Enter</kbd>,
              then step with <kbd>n</kbd>/<kbd>Shift+N</kbd> to peek inside collapsed files.
            </li>
            <li>
              <strong>Preview:</strong> Clicking <strong>Preview</strong> on any pin or symbol opens
              the exact source line on GitHub.
            </li>
          </ul>
        </div>
      ) : null}

      {popover === 'install' ? (
        <div className="bbd-popover" role="dialog" aria-label="Install Breadboard" ref={popoverRef}>
          <div className="bbd-popover-head">
            <span className="bbd-popover-title">Install Codebase Breadboard</span>
            <button
              type="button"
              className="bbd-popover-close"
              aria-label="Close install instructions"
              onClick={() => setPopover(null)}
            >
              ×
            </button>
          </div>
          <div className="bbd-install-group">
            {INSTALL_COMMANDS.map((item) => (
              <div key={item.id}>
                <div className="bbd-install-label">{item.label}</div>
                <div className="bbd-code-row">
                  <code>{item.command}</code>
                  <button
                    type="button"
                    className="bbd-copy-btn"
                    onClick={() => void handleCopyCommand(item.id, item.command)}
                  >
                    {copiedId === item.id ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="bbd-popover-footer">
            <span>MIT License · Isolated local storage</span>
            <a href={repoUrl} target="_blank" rel="noopener noreferrer">
              View on GitHub ↗
            </a>
          </div>
        </div>
      ) : null}

      <main className="bbd-stage">
        <div className="bbd-frame">
          {host ? (
            <BreadboardApp key={resetKey} host={host} />
          ) : loadError ? (
            <div className="bbd-status-screen" role="alert">
              <div>Could not load demo snapshot: {loadError}</div>
              <button
                type="button"
                className="bbd-retry-btn"
                onClick={() => setLoadNonce((value) => value + 1)}
              >
                Retry
              </button>
            </div>
          ) : (
            <div className="bbd-status-screen">Loading codebase-breadboard snapshot…</div>
          )}
        </div>
      </main>
    </div>
  );
}
