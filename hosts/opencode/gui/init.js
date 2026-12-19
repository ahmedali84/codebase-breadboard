// OpenCode Desktop Rune (`>= 2.6.4`) Psychoscript GUI plugin for Breadboard.
// Registers a native right-side panel, `+` launcher item, and `/breadboard`
// command, hosting Breadboard's single-file React MCP App (`app.html`) inside
// an isolated `ui.embed` surface wired over `Server.RpcAsync`.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const {
    createEmbedBridgeController,
    extractErrorMessage,
    unwrapRpcOutput,
} = require("./bridge.js");

const PANEL_ID = "main";
const ICON_NAME = "breadboard";
const HTML_RETRY_DELAYS_SEC = [0.2, 0.4, 0.8, 1.2];

/** @type {UiBoxProps} */
const CARD_CONTAINER = Object.freeze({
    w: "full",
    h: "full",
    grow: 1,
    pad: 20,
    gap: 10,
    align: "center",
    justify: "center",
    fill: "bg-base",
});

/** @type {UiTextProps} */
const CARD_TITLE = Object.freeze({
    size: 14,
    weight: "semibold",
    color: "text-strong",
    align: "center",
});

/** @type {UiTextProps} */
const CARD_DETAIL = Object.freeze({
    size: 12,
    color: "text-weak",
    align: "center",
    wrap: true,
    maxW: 320,
});

module.exports = plugin.defineWindow((ctx) => {
    const Layout = ctx.GetService("Layout");
    const Sessions = ctx.GetService("Sessions");
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const Theme = ctx.GetService("Theme");
    const System = ctx.GetService("System");
    const Workspace = ctx.GetService("Workspace");
    const Links = ctx.GetService("Links");
    const Embeds = ctx.GetService("Embeds");
    const Browser = ctx.GetService("Browser");

    const changed = ctx.CreateSignal();
    const commandId = `${ctx.id}.toggle`;

    /** @type {Map<string, Promise<string>>} */
    const htmlCache = new Map();

    /** @type {Connection[]} */
    const connections = [];

    let disposed = false;
    let bootGen = 0;

    /** @type {"idle" | "loading" | "ready" | "error" | "unavailable"} */
    let phase = "idle";
    let statusMessage = "Loading Breadboard…";
    /** @type {string | null} */
    let embedId = null;
    /** @type {string | null} */
    let embedServerKey = null;

    /** @type {{ sessionId: string, directory: string, active: boolean, width: number, height: number } | null} */
    let lastPanelProps = null;
    /** @type {string | null} */
    let lastSyncedSessionKey = null;
    /** @type {boolean | null} */
    let lastSyncedVisible = null;
    let syncScheduled = false;
    let mountScheduled = false;

    function redraw() {
        if (!disposed) {
            changed.Fire();
        }
    }

    /**
     * Resolve the active session metadata for the Breadboard panel.
     * @returns {{ readonly id: string, readonly serverId?: string, readonly directory?: string } | null}
     */
    function currentSession() {
        if (lastPanelProps && lastPanelProps.sessionId) {
            const found = Sessions.Get(lastPanelProps.sessionId);
            if (found) return found;
            return {
                id: lastPanelProps.sessionId,
                serverId: Servers.Current() || "local",
                directory: lastPanelProps.directory,
            };
        }
        const routed = Sessions.Routed();
        if (routed) return routed;
        return null;
    }

    /**
     * @returns {string}
     */
    function currentServerKey() {
        const sess = currentSession();
        if (sess && sess.serverId) return sess.serverId;
        return Servers.Current() || "local";
    }

    const bridge = createEmbedBridgeController({
        postMessage(payload) {
            if (!embedId || disposed) return false;
            return Embeds.PostMessage(embedId, payload);
        },
        getSession: currentSession,
        listSessions() {
            const sess = currentSession();
            if (sess && sess.serverId) {
                return Sessions.List({ server: sess.serverId });
            }
            return Sessions.List();
        },
        getTheme() {
            return Theme;
        },
        isVisible() {
            if (!lastPanelProps) return true;
            return Boolean(lastPanelProps.active);
        },
        callRpc(rpcId, method, input, options) {
            return Server.RpcAsync(rpcId, method, input, options);
        },
        sendPrompt(session, text) {
            const encodedId = Server.EncodeUri(session.id);
            /** @type {ServerRequestOptions} */
            const opts = {};
            if (session.serverId) opts.server = session.serverId;
            if (session.directory) opts.directory = session.directory;
            return Server.RequestAsync("POST", `/api/session/${encodedId}/prompt`, { text }, opts);
        },
        openFile(session, rawPath, line) {
            const baseDir = session.directory || "";
            const rel = baseDir !== "" ? Workspace.Relative(rawPath, baseDir) : null;
            if (rel) {
                try {
                    /** @type {OpenFileOptions | undefined} */
                    const fileOpts = line !== undefined ? { startLine: line, endLine: line } : undefined;
                    Workspace.OpenFile(session.id, rel, fileOpts);
                    return { opened: true };
                } catch (_) {
                    // Fall through to link routing below.
                }
            }
            const opened = Links.Open({
                href: rel || rawPath,
                sessionId: session.id,
                exact: true,
            });
            return opened
                ? { opened: true }
                : { opened: false, error: `Could not open ${rawPath} in OpenCode.` };
        },
        copyText(text) {
            System.CopyText(text);
            return true;
        },
        onInitialized() {
            if (disposed) return;
            phase = "ready";
            statusMessage = "";
            redraw();
        },
        onError(message) {
            console.error("[breadboard]", message);
        },
    });

    function closeEmbed() {
        const prev = embedId;
        embedId = null;
        embedServerKey = null;
        bridge.reset();
        if (prev) {
            try {
                Embeds.Close(prev);
            } catch (_) {}
        }
    }

    /**
     * Fetch and cache Breadboard's single-file `app.html` for `serverKey`,
     * retrying briefly when the local OpenCode server plugin is still booting.
     * @param {string} serverKey
     * @param {string | undefined} directory
     * @param {number} gen
     * @returns {Promise<string>}
     */
    function loadAppHtml(serverKey, directory, gen) {
        const cached = htmlCache.get(serverKey);
        if (cached) return cached;

        const pending = (async () => {
            for (let attempt = 0; ; attempt += 1) {
                if (disposed || gen !== bootGen) {
                    throw new Error("Aborted");
                }
                /** @type {ServerRequestOptions} */
                const opts = { server: serverKey };
                if (directory) opts.directory = directory;
                const res = await Server.RpcAsync("breadboard", "appHtml", {}, opts);
                try {
                    const out = unwrapRpcOutput(res);
                    const html = out && typeof out.html === "string" ? out.html : "";
                    if (html === "" || html.indexOf('<div id="root"></div>') === -1) {
                        throw new Error("Breadboard server returned an invalid MCP App HTML payload.");
                    }
                    return html;
                } catch (err) {
                    /** @type {{ rpcType?: string, status?: number }} */
                    const typed = /** @type {any} */ (err);
                    const retryable =
                        typed.rpcType === "rpc.unavailable" ||
                        typed.status === 0 ||
                        typed.status === 503;
                    const delay = HTML_RETRY_DELAYS_SEC[attempt];
                    if (!retryable || delay === undefined || disposed || gen !== bootGen) {
                        throw err;
                    }
                    await task.wait(delay);
                }
            }
        })().catch((err) => {
            htmlCache.delete(serverKey);
            throw err;
        });

        htmlCache.set(serverKey, pending);
        return pending;
    }

    /**
     * @returns {{ blocked: boolean, title: string, detail: string, canOpenBrowser: boolean, loading: boolean }}
     */
    function inspectEmbedEngine() {
        if (!Embeds.Available()) {
            return {
                blocked: true,
                title: "Breadboard requires OpenCode Desktop",
                detail: "Embedded web views are unavailable on this platform build (such as OpenCode Web).",
                canOpenBrowser: false,
                loading: false,
            };
        }
        const eng = Browser.Engine();
        if (!eng) {
            return { blocked: false, title: "", detail: "", canOpenBrowser: false, loading: false };
        }
        if (eng.state === "unsupported") {
            return {
                blocked: true,
                title: "Browser engine unsupported",
                detail: eng.message || "OpenCode's embedded browser engine is not supported on this platform.",
                canOpenBrowser: false,
                loading: false,
            };
        }
        if (eng.state === "missing" || eng.state === "paused" || eng.state === "failed") {
            const detail =
                eng.state === "missing"
                    ? "Breadboard renders inside OpenCode's isolated browser engine. Open a Browser tab once to install it, then click Retry."
                    : eng.state === "paused"
                        ? "OpenCode's browser engine download is paused. Resume it in Browser, then click Retry."
                        : eng.message || "OpenCode's browser engine failed to start. Open Browser or click Retry.";
            return {
                blocked: true,
                title: eng.state === "failed" ? "Browser engine failed to start" : "Browser engine required",
                detail,
                canOpenBrowser: Browser.Available(),
                loading: false,
            };
        }
        if (eng.state === "downloading" || eng.state === "verifying") {
            return {
                blocked: true,
                title: eng.state === "downloading" ? "Downloading browser engine…" : "Verifying browser engine…",
                detail: "Breadboard will load automatically once OpenCode's browser engine is ready.",
                canOpenBrowser: false,
                loading: true,
            };
        }
        return { blocked: false, title: "", detail: "", canOpenBrowser: false, loading: false };
    }

    /**
     * Boot or re-create the isolated Breadboard `ui.embed` surface.
     * @param {{ clearHtmlCache?: boolean }} [opts]
     */
    function startMount(opts) {
        if (disposed) return;
        const myGen = ++bootGen;
        const serverKey = currentServerKey();
        if (opts && opts.clearHtmlCache) {
            htmlCache.delete(serverKey);
        }

        const engineCheck = inspectEmbedEngine();
        if (engineCheck.blocked) {
            closeEmbed();
            phase = engineCheck.loading ? "loading" : "unavailable";
            statusMessage = engineCheck.detail;
            redraw();
            return;
        }

        closeEmbed();
        phase = "loading";
        statusMessage = "Loading Breadboard…";
        redraw();

        task.spawn(async () => {
            try {
                const sess = currentSession();
                const html = await loadAppHtml(serverKey, sess ? sess.directory : undefined, myGen);
                if (disposed || myGen !== bootGen) return;

                const width = lastPanelProps && lastPanelProps.width > 0 ? lastPanelProps.width : 480;
                const height = lastPanelProps && lastPanelProps.height > 0 ? lastPanelProps.height : 640;

                const createdId = await Embeds.CreateAsync({
                    html,
                    title: "Breadboard",
                    width,
                    height,
                    backgroundColor: "bg-base",
                });
                if (disposed || myGen !== bootGen) {
                    try {
                        Embeds.Close(createdId);
                    } catch (_) {}
                    return;
                }

                embedId = createdId;
                embedServerKey = serverKey;
                bridge.reset();
                // Queued by Rune until `sync_ready_embed` installs `window.opencode.postMessage`,
                // then immediately delivered so `OpencodeEmbedTransport` flushes `ui/initialize`.
                bridge.sendHostReady();
                redraw();
            } catch (err) {
                if (disposed || myGen !== bootGen) return;
                const msg = extractErrorMessage(err);
                console.error("[breadboard] startMount failed:", msg);
                closeEmbed();
                phase = "error";
                statusMessage = `Failed to load Breadboard: ${msg}`;
                redraw();
            }
        });
    }

    function scheduleSync() {
        if (syncScheduled || disposed) return;
        syncScheduled = true;
        task.defer(() => {
            syncScheduled = false;
            if (disposed) return;

            const serverKey = currentServerKey();
            if (embedId && embedServerKey && embedServerKey !== serverKey) {
                startMount();
                return;
            }

            if (!bridge.isInitialized()) return;

            const sess = currentSession();
            const sessionKey = sess ? `${sess.serverId || "local"}\n${sess.id}\n${sess.directory || ""}` : "";
            const visible = lastPanelProps ? Boolean(lastPanelProps.active) : true;

            if (sessionKey !== lastSyncedSessionKey) {
                lastSyncedSessionKey = sessionKey;
                bridge.pushWorkspaceUpdate();
            }
            if (visible !== lastSyncedVisible) {
                lastSyncedVisible = visible;
                bridge.pushHostContext();
            }
        });
    }

    function scheduleMountIfNeeded() {
        if (mountScheduled || disposed) return;
        mountScheduled = true;
        task.defer(() => {
            mountScheduled = false;
            if (disposed) return;
            if (phase === "idle" || (phase === "unavailable" && !inspectEmbedEngine().blocked)) {
                startMount();
            }
        });
    }

    // Connect host signals BEFORE any embed can be created so no message is missed.
    connections.push(
        Embeds.Message.Connect((id, payload) => {
            if (disposed || !embedId || id !== embedId) return;
            task.spawn(() => bridge.handleMessage(payload));
        }),
    );

    connections.push(
        Embeds.Changed.Connect((id) => {
            if (disposed || !embedId || id !== embedId) return;
            const st = Embeds.State(id);
            if (!st) return;
            if (st.status === "error") {
                console.error("[breadboard] embed entered error state:", st.error || "unknown");
                phase = "error";
                statusMessage = st.error || "Embedded Breadboard view encountered an error.";
                redraw();
            } else if (st.status === "closed") {
                console.warn("[breadboard] embed closed unexpectedly");
                embedId = null;
                embedServerKey = null;
                bridge.reset();
                phase = "error";
                statusMessage = "Breadboard web surface closed unexpectedly.";
                redraw();
            } else if (st.status === "ready" && !bridge.isInitialized()) {
                bridge.sendHostReady();
                redraw();
            }
        }),
    );

    connections.push(
        Theme.Changed.Connect(() => {
            if (disposed) return;
            bridge.pushHostContext();
            redraw();
        }),
    );

    connections.push(
        Sessions.RoutedChanged.Connect(() => {
            if (disposed) return;
            scheduleSync();
            redraw();
        }),
    );

    connections.push(
        Browser.Changed.Connect(() => {
            if (disposed) return;
            if ((phase === "unavailable" || phase === "loading") && !embedId && !inspectEmbedEngine().blocked) {
                startMount();
            } else {
                redraw();
            }
        }),
    );

    connections.push(
        Server.Connected.Connect((connected) => {
            if (disposed || !connected) return;
            if (phase === "error" && !embedId) {
                startMount({ clearHtmlCache: true });
            }
        }),
    );

    ctx.Disposing.Connect(() => {
        disposed = true;
        bootGen += 1;
        for (let i = 0; i < connections.length; i += 1) {
            try {
                connections[i].Disconnect();
            } catch (_) {}
        }
        connections.length = 0;
        closeEmbed();
    });

    /**
     * @param {View} view
     * @param {string} title
     * @param {string} detail
     * @param {{ loading?: boolean, showRetry?: boolean, showOpenBrowser?: boolean, sessionId?: string }} opts
     */
    function renderStatusCard(view, title, detail, opts) {
        /** @type {(UiNode | false)[]} */
        const children = [];
        if (opts.loading) {
            children.push(ui.loader({ size: 18 }));
        } else {
            children.push(ui.icon(ICON_NAME, { size: 22, color: "icon-weak" }));
        }
        children.push(ui.text(title, CARD_TITLE));
        if (detail !== "") {
            children.push(ui.text(detail, CARD_DETAIL));
        }

        /** @type {UiNode[]} */
        const actions = [];
        if (opts.showOpenBrowser) {
            actions.push(
                ui.button({
                    key: "breadboard-open-browser",
                    text: "Open Browser",
                    variant: "primary",
                    size: "small",
                    onPress: view.Handler(() => {
                        task.spawn(async () => {
                            try {
                                await Browser.OpenAsync({
                                    url: "about:blank",
                                    sessionId: opts.sessionId,
                                });
                            } catch (_) {}
                        });
                    }),
                }),
            );
        }
        if (opts.showRetry) {
            actions.push(
                ui.button({
                    key: "breadboard-retry",
                    text: "Retry",
                    variant: opts.showOpenBrowser ? "outline" : "primary",
                    size: "small",
                    onPress: view.Handler(() => {
                        startMount({ clearHtmlCache: true });
                    }),
                }),
            );
        }
        if (actions.length > 0) {
            children.push(ui.row({ gap: 8, mt: 4, align: "center", justify: "center" }, actions));
        }

        return ui.col(CARD_CONTAINER, children);
    }

    ctx.AddPanel({
        id: PANEL_ID,
        title: "Breadboard",
        description: "Codebase architecture graph",
        icon: ICON_NAME,
        pane: "side",
        width: 480,
        launcher: false,
        mobile: {
            title: "Breadboard",
            order: 50,
            kind: "menu",
            icon: ICON_NAME,
            cached: true,
        },
        onFocus() {
            if (phase === "idle" || phase === "unavailable") {
                scheduleMountIfNeeded();
            } else {
                scheduleSync();
            }
        },
        render(view, props) {
            const prev = lastPanelProps;
            lastPanelProps = {
                sessionId: props.sessionId,
                directory: props.directory,
                active: props.active,
                width: props.width,
                height: props.height,
            };

            if (phase === "idle" || (phase === "unavailable" && !inspectEmbedEngine().blocked)) {
                scheduleMountIfNeeded();
            } else if (
                !prev ||
                prev.sessionId !== props.sessionId ||
                prev.directory !== props.directory ||
                prev.active !== props.active
            ) {
                scheduleSync();
            }

            // Subscribe Rune's outer surface memoization to local state and theme changes.
            // IMPORTANT: Do NOT wrap `ui.embed(...)` in `view.Memo(...)`: Rune's
            // `EmbedSurfaceGuard` clears `EMBEDS.surface_embeds` whenever `render()` runs
            // (`executed == true`) without invoking `ui.embed(...)` (`note_embed_drawn`),
            // which causes Rune to freeze/drop the embed frame (blank screen) and stop
            // polling `Embeds.Message` (60s RPC timeout).
            void changed.Version();
            void Theme.IsDark();

            const engine = inspectEmbedEngine();
            if (engine.blocked) {
                return renderStatusCard(view, engine.title, engine.detail, {
                    loading: engine.loading,
                    showRetry: !engine.loading && Embeds.Available(),
                    showOpenBrowser: engine.canOpenBrowser,
                    sessionId: props.sessionId,
                });
            }

            if (phase === "error") {
                return renderStatusCard(view, "Breadboard unavailable", statusMessage, {
                    showRetry: true,
                    sessionId: props.sessionId,
                });
            }

            if (embedId) {
                void Embeds.State(embedId);
                return ui.embed({
                    key: "breadboard-embed",
                    embed: embedId,
                    w: "full",
                    h: "full",
                    grow: 1,
                    label: "Breadboard Codebase Graph",
                });
            }

            return renderStatusCard(view, "Loading Breadboard…", statusMessage, {
                loading: true,
                sessionId: props.sessionId,
            });
        },
    });

    ctx.AddMenuItem({
        menu: "session.panel",
        id: "open",
        title: "Breadboard",
        description: "Codebase architecture graph",
        icon: ICON_NAME,
        keybind: commandId,
        opened(sessionId) {
            return Layout.PanelState(PANEL_ID, sessionId) !== "closed";
        },
        hover() {
            if (Browser.Available()) {
                Browser.Prepare(10);
            }
        },
        run() {
            Layout.OpenPanel(PANEL_ID);
        },
    });

    ctx.AddCommand({
        id: "toggle",
        title: "Breadboard",
        description: "Toggle the Breadboard codebase graph side panel",
        keywords: "graph codebase map architecture breadboard",
        section: "navigation",
        slash: { name: "breadboard" },
        requiresSession: true,
        run() {
            Layout.TogglePanel(PANEL_ID);
        },
    });
});
