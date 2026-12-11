import { createEffect, onCleanup, onMount } from 'solid-js';
import {
  AppBridge,
  PostMessageTransport,
} from '@modelcontextprotocol/ext-apps/app-bridge';
import {
  Command,
  MenuItem,
  Panel,
  Plugin,
  usePanel,
  type PanelProps,
  type PanelTab,
} from '@opencode/plugin/gui';
import { BreadboardOpenCodeRpc, type BreadboardAppHtmlOutput } from './rpc.js';
import {
  attachOpenCodeBridgeHandlers,
  buildOpenCodeHostContext,
  extractRpcErrorMessage,
  OPENCODE_BRIDGE_HOST_INFO,
} from './bridge.js';

/**
 * 16px-grid Breadboard icon drawn with `currentColor` and zero `id` attributes
 * to satisfy OpenCode's plugin icon contract.
 */
export const BREADBOARD_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none">
  <rect x="2.25" y="1.75" width="3.5" height="12.5" rx="1" stroke="currentColor" stroke-width="1.3"/>
  <rect x="10.25" y="1.75" width="3.5" height="12.5" rx="1" stroke="currentColor" stroke-width="1.3"/>
  <circle cx="4" cy="4.75" r="0.85" fill="currentColor"/>
  <circle cx="4" cy="8" r="0.85" fill="currentColor"/>
  <circle cx="4" cy="11.25" r="0.85" fill="currentColor"/>
  <circle cx="12" cy="4.75" r="0.85" fill="currentColor"/>
  <circle cx="12" cy="8" r="0.85" fill="currentColor"/>
  <circle cx="12" cy="11.25" r="0.85" fill="currentColor"/>
  <path d="M5.75 4.75C7.8 4.75 8.2 8 10.25 8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>
  <path d="M5.75 11.25C7.8 11.25 8.2 4.75 10.25 4.75" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity="0.65"/>
</svg>`;

const PANEL_ID = 'main';

export default Plugin.define({
  icons: {
    breadboard: BREADBOARD_ICON_SVG,
  },
  setup(ctx) {
    const panelKey = `${ctx.id}:${PANEL_ID}`;
    const commandId = `${ctx.id}.toggle`;
    const htmlCache = new Map<string, Promise<string>>();

    // Cache the tab object so session switches do not re-render the strip trigger.
    const mainTab: PanelTab = {
      id: PANEL_ID,
      title: 'Breadboard',
      closable: 'hover',
      fallback: false,
    };

    const loadHtmlForSession = (session: PanelProps['session'], signal: AbortSignal): Promise<string> => {
      const cacheKey = `${session.server.id}\n${session.server.url}`;
      const existing = htmlCache.get(cacheKey);
      if (existing) return existing;

      const location = session.location ?? (session.directory ? { directory: session.directory } : undefined);
      const retryDelaysMs = [200, 400, 800, 1200];
      const fetchHtmlWithRetry = async (): Promise<string> => {
        for (let attempt = 0; ; attempt += 1) {
          try {
            const res = await session.server.client
              .rpc(BreadboardOpenCodeRpc)
              .appHtml({}, { location, signal });
            const html = (res as BreadboardAppHtmlOutput | undefined)?.html;
            if (typeof html !== 'string' || !html.includes('<div id="root"></div>')) {
              throw new Error('Breadboard server returned an invalid MCP App HTML payload.');
            }
            return html;
          } catch (err) {
            const rpcType =
              err && typeof err === 'object' ? (err as { readonly type?: unknown }).type : undefined;
            const delayMs = retryDelaysMs[attempt];
            if (rpcType !== 'rpc.unavailable' || delayMs === undefined || signal.aborted) {
              throw err;
            }
            await new Promise<void>((resolve, reject) => {
              const timer = setTimeout(() => {
                signal.removeEventListener('abort', onAbort);
                resolve();
              }, delayMs);
              const onAbort = () => {
                clearTimeout(timer);
                reject(signal.reason ?? new Error('Aborted'));
              };
              signal.addEventListener('abort', onAbort, { once: true });
            });
          }
        }
      };

      const pending = fetchHtmlWithRetry().catch((err) => {
        htmlCache.delete(cacheKey);
        throw err;
      });

      htmlCache.set(cacheKey, pending);
      return pending;
    };

    const openBreadboard = () => {
      const session = ctx.sessions.current();
      if (!session) return;
      ctx.layout.open(panelKey, session);
    };

    const toggleBreadboard = () => {
      const session = ctx.sessions.current();
      if (!session) return;
      ctx.layout.toggle(panelKey, session);
    };

    ctx.add(Panel, {
      id: PANEL_ID,
      region: 'side',
      width: 480,
      mobile: {
        title: 'Breadboard',
        order: 50,
        kind: 'menu',
        icon: ctx.icons.breadboard,
        cached: true,
      },
      list(input) {
        return input.open.includes(PANEL_ID) ? [mainTab] : [];
      },
      render(props) {
        // Never destructure `props`: `props.session` and `props.tab` are reactive getters.
        const panel = usePanel();

        const container = document.createElement('div');
        container.style.cssText =
          'position:relative;width:100%;height:100%;display:flex;flex-direction:column;overflow:hidden;background:transparent;';

        const overlay = document.createElement('div');
        overlay.style.cssText =
          'position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:16px;text-align:center;font-size:13px;z-index:2;pointer-events:auto;';

        const statusText = document.createElement('div');
        statusText.textContent = 'Loading Breadboard…';
        statusText.style.cssText = 'opacity:0.78;max-width:320px;line-height:1.45;word-break:break-word;';
        overlay.appendChild(statusText);

        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.textContent = 'Retry';
        retryBtn.style.cssText =
          'display:none;padding:5px 12px;border-radius:6px;border:1px solid currentColor;background:transparent;color:inherit;font-size:12px;cursor:pointer;';
        overlay.appendChild(retryBtn);

        const iframe = document.createElement('iframe');
        iframe.title = 'Breadboard Codebase Graph';
        iframe.setAttribute('sandbox', 'allow-scripts allow-forms');
        iframe.style.cssText =
          'width:100%;height:100%;flex:1 1 auto;border:0;display:block;background:transparent;';

        container.appendChild(iframe);
        container.appendChild(overlay);

        let disposed = false;
        let bridge: AppBridge | null = null;
        let bridgeConnected = false;
        let bridgeInitialized = false;
        let pushWorkspaceUpdate: (() => Promise<void>) | null = null;
        let activeAbort: AbortController | null = null;
        let themeObserver: MutationObserver | null = null;

        const currentHostContext = () =>
          buildOpenCodeHostContext({
            mode: ctx.appearance.mode(),
            monoFont: ctx.appearance.font('mono'),
            visible: panel.visible(),
          });

        const syncHostContext = () => {
          if (!bridge || !bridgeConnected) return;
          try {
            bridge.setHostContext(currentHostContext());
          } catch {
            // Ignore transient transport teardown races.
          }
        };

        const showLoading = (message: string) => {
          overlay.style.display = 'flex';
          statusText.textContent = message;
          retryBtn.style.display = 'none';
        };

        const showError = (message: string) => {
          overlay.style.display = 'flex';
          statusText.textContent = message;
          retryBtn.style.display = 'inline-block';
        };

        const hideOverlay = () => {
          overlay.style.display = 'none';
          retryBtn.style.display = 'none';
        };

        const teardownBridge = () => {
          activeAbort?.abort();
          activeAbort = null;
          bridgeConnected = false;
          bridgeInitialized = false;
          pushWorkspaceUpdate = null;
          const prev = bridge;
          bridge = null;
          if (prev) {
            void prev.close().catch(() => {});
          }
        };

        const mountBridge = async () => {
          teardownBridge();
          if (disposed) return;

          const abort = new AbortController();
          activeAbort = abort;
          showLoading('Loading Breadboard…');

          try {
            const html = await loadHtmlForSession(props.session, abort.signal);
            if (disposed || abort.signal.aborted) return;

            const contentWindow = iframe.contentWindow;
            if (!contentWindow) {
              throw new Error('Breadboard iframe failed to attach to the window.');
            }

            const nextBridge = new AppBridge(
              null,
              OPENCODE_BRIDGE_HOST_INFO,
              { serverTools: {}, message: {} },
              { hostContext: currentHostContext() },
            );

            const handlers = attachOpenCodeBridgeHandlers(nextBridge, {
              getSession: () => props.session,
              getScreen: () => props.screen,
              openLink: (link) =>
                ctx.links.open({
                  href: link.href,
                  session: link.session as PanelProps['session'],
                  exact: link.exact,
                }),
              openLayoutTab: (key, session) =>
                ctx.layout.open(key, session as PanelProps['session']),
              copyText: (text) => ctx.system.copy(text),
            });

            nextBridge.addEventListener('initialized', () => {
              if (disposed || bridge !== nextBridge) return;
              bridgeInitialized = true;
              hideOverlay();
              syncHostContext();
              void handlers.pushWorkspaceUpdate().catch(() => {});
            });

            bridge = nextBridge;
            pushWorkspaceUpdate = handlers.pushWorkspaceUpdate;

            // Connect transport BEFORE setting srcdoc so ui/initialize is never missed.
            const transport = new PostMessageTransport(contentWindow, contentWindow);
            await nextBridge.connect(transport);
            if (disposed || abort.signal.aborted) {
              void nextBridge.close().catch(() => {});
              return;
            }
            bridgeConnected = true;

            iframe.srcdoc = html;
          } catch (err) {
            if (disposed || abort.signal.aborted) return;
            showError(`Failed to load Breadboard: ${extractRpcErrorMessage(err)}`);
          }
        };

        retryBtn.addEventListener('click', () => {
          void mountBridge();
        });

        onMount(() => {
          void mountBridge();

          if (typeof MutationObserver !== 'undefined' && document.documentElement) {
            themeObserver = new MutationObserver(() => {
              syncHostContext();
            });
            themeObserver.observe(document.documentElement, {
              attributes: true,
              attributeFilter: ['class', 'style', 'data-theme', 'data-color-scheme'],
            });
          }
        });

        // Push updated workspace whenever the user switches sessions or worktrees.
        createEffect(() => {
          const directory = props.session.directory;
          const sessionKey = props.session.key;
          void directory;
          void sessionKey;
          if (bridgeInitialized && pushWorkspaceUpdate) {
            void pushWorkspaceUpdate().catch(() => {});
          } else if (!bridge && !activeAbort && retryBtn.style.display !== 'none') {
            void mountBridge();
          }
        });

        // Keep iframe theme, font, and visibility in sync with OpenCode Desktop.
        createEffect(() => {
          const mode = ctx.appearance.mode();
          const mono = ctx.appearance.font('mono');
          const visible = panel.visible();
          void mode;
          void mono;
          void visible;
          syncHostContext();
        });

        onCleanup(() => {
          disposed = true;
          themeObserver?.disconnect();
          themeObserver = null;
          teardownBridge();
        });

        return container;
      },
    });

    ctx.add(MenuItem, () => {
      const session = ctx.sessions.current();
      const opened = session ? ctx.layout.state(panelKey, session) !== 'closed' : false;
      return {
        menu: 'session.panel' as const,
        id: 'open',
        title: 'Breadboard',
        icon: ctx.icons.breadboard,
        keybind: commandId,
        opened,
        run: openBreadboard,
      };
    });

    ctx.add(Command, () => ({
      id: 'toggle',
      title: 'Breadboard',
      description: 'Toggle the Breadboard codebase graph side panel',
      keywords: 'graph codebase map architecture breadboard',
      section: 'navigation' as const,
      slash: { name: 'breadboard' },
      enabled: Boolean(ctx.sessions.current()),
      run: toggleBreadboard,
    }));
  },
});
