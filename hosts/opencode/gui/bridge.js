// Pure CommonJS JSON-RPC 2.0 host bridge connecting OpenCode Desktop Rune's
// Psychoscript `Embeds` service to Breadboard's single-file `@breadboard/mcp-app`
// React bundle (`app.html`).

const OPENCODE_BRIDGE_HOST_INFO = Object.freeze({
    name: "opencode-breadboard-rune-bridge",
    version: "0.1.0",
});

const DEFAULT_MCP_APP_PROTOCOL_VERSION = "2026-01-26";
const BREADBOARD_EMBED_HOST_READY_KEY = "__breadboardHostReady";
const DEFAULT_RPC_TIMEOUT_SECONDS = 45;

const BREADBOARD_BRIDGE_METHODS = Object.freeze({
    openFile: "breadboard/open-file",
    copyText: "breadboard/copy-text",
});

/** @type {Readonly<Record<string, string>>} */
const BREADBOARD_APP_TOOL_TO_RPC_ENDPOINT = Object.freeze({
    breadboard_app_read_chunk: "readChunk",
    breadboard_app_check_environment: "checkEnvironment",
    breadboard_app_get_workspace_state: "getWorkspaceState",
    breadboard_app_refresh_workspace: "refresh",
    breadboard_app_get_git_log: "getGitLog",
    breadboard_app_get_git_recency: "getGitRecency",
    breadboard_app_get_ui_state: "getUiState",
    breadboard_app_save_ui_state: "saveUiState",
    breadboard_app_get_community_schemes: "getCommunitySchemes",
    breadboard_app_delete_community_scheme: "deleteCommunityScheme",
});

/**
 * Mapping from SEP-1865 MCP Apps CSS theme variables to OpenCode Rune semantic
 * color tokens resolved via `Theme.Resolve(token)`.
 * @type {ReadonlyArray<readonly [string, SemanticToken]>}
 */
const RUNE_THEME_TOKEN_MAP = Object.freeze([
    ["--color-background-primary", "bg-base"],
    ["--color-background-secondary", "surface-1"],
    ["--color-background-tertiary", "surface-2"],
    ["--color-border-primary", "border-weak"],
    ["--color-border-secondary", "border-base"],
    ["--color-text-primary", "text-strong"],
    ["--color-text-secondary", "text-base"],
    ["--color-text-tertiary", "text-weak"],
    ["--color-text-inverse", "text-on-accent"],
    ["--color-ring-primary", "accent"],
    ["--color-text-success", "status-success"],
    ["--color-text-warning", "status-warning"],
    ["--color-text-danger", "status-danger"],
]);

/**
 * @typedef {{
 *   readonly id: string,
 *   readonly serverId?: string,
 *   readonly directory?: string,
 * }} BridgeSession
 */

/**
 * @typedef {{
 *   IsDark: () => boolean,
 *   Resolve: (color: Color) => string,
 *   Font: (family: FontFamily) => string,
 * }} BridgeThemeLike
 */

/**
 * @typedef {{
 *   readonly ok: boolean,
 *   readonly status: number,
 *   readonly json?: any,
 *   readonly text?: string,
 *   readonly error?: string,
 * }} BridgeServerResponse
 */

/**
 * @typedef {{
 *   postMessage: (payload: any) => boolean,
 *   getSession: () => BridgeSession | null,
 *   listSessions?: () => ReadonlyArray<BridgeSession>,
 *   getTheme: () => BridgeThemeLike,
 *   isVisible: () => boolean,
 *   callRpc: (
 *     rpcId: string,
 *     method: string,
 *     input?: any,
 *     options?: { server?: string, directory?: string, timeout?: number },
 *   ) => Promise<BridgeServerResponse>,
 *   sendPrompt: (session: BridgeSession, text: string) => Promise<BridgeServerResponse>,
 *   openFile: (session: BridgeSession, filePath: string, line?: number) => { opened: boolean, error?: string },
 *   copyText: (text: string) => boolean,
 *   onInitialized?: () => void,
 *   onError?: (message: string) => void,
 * }} RuneEmbedBridgeDeps
 */

/**
 * Extract human-readable text from an unknown error or RPC failure object.
 * @param {unknown} err
 * @returns {string}
 */
function extractErrorMessage(err) {
    if (err instanceof Error && err.message) {
        return err.message;
    }
    if (err && typeof err === "object") {
        /** @type {Record<string, unknown>} */
        const rec = /** @type {any} */ (err);
        if (typeof rec.message === "string" && rec.message.trim() !== "") {
            return rec.message.trim();
        }
        if (typeof rec.error === "string" && rec.error.trim() !== "") {
            return rec.error.trim();
        }
        if (typeof rec.type === "string" && rec.type.trim() !== "") {
            return rec.type.trim();
        }
    }
    return String(err);
}

/**
 * Extract an error message from a Rune `ServerResponse`.
 * @param {BridgeServerResponse | null | undefined} res
 * @returns {string}
 */
function extractServerError(res) {
    if (!res || typeof res !== "object") {
        return "No response from OpenCode server.";
    }
    if (res.json && typeof res.json === "object") {
        const msg = extractErrorMessage(res.json);
        if (msg && msg !== "[object Object]") {
            return msg;
        }
    }
    if (typeof res.error === "string" && res.error.trim() !== "") {
        return res.error.trim();
    }
    if (typeof res.text === "string" && res.text.trim() !== "") {
        return res.text.trim();
    }
    return res.status > 0 ? `OpenCode server returned HTTP ${res.status}.` : "OpenCode server unavailable.";
}

/**
 * Unwrap an OpenCode `/api/rpc/<id>/<method>` `ServerResponse`.
 * `packages/server/src/handlers/rpc.ts` wraps successful return values in `{ output }`.
 * @param {BridgeServerResponse | null | undefined} res
 * @returns {any}
 */
function unwrapRpcOutput(res) {
    if (!res || !res.ok) {
        /** @type {Error & { rpcType?: string, status?: number }} */
        const err = new Error(extractServerError(res));
        if (res && res.json && typeof res.json === "object" && typeof res.json.type === "string") {
            err.rpcType = res.json.type;
        }
        if (res && typeof res.status === "number") {
            err.status = res.status;
        }
        throw err;
    }
    const body = res.json;
    if (body && typeof body === "object" && Object.prototype.hasOwnProperty.call(body, "output")) {
        return body.output;
    }
    return body;
}

/**
 * Extract concatenated plain text from MCP `ui/message` content blocks.
 * @param {unknown} content
 * @returns {string}
 */
function extractMessageText(content) {
    if (!Array.isArray(content)) return "";
    /** @type {string[]} */
    const parts = [];
    for (let i = 0; i < content.length; i += 1) {
        const block = content[i];
        if (block && typeof block === "object" && block.type === "text" && typeof block.text === "string") {
            const trimmed = block.text.trim();
            if (trimmed !== "") {
                parts.push(trimmed);
            }
        }
    }
    return parts.join("\n\n");
}

/**
 * Build a deduplicated workspace list prioritizing an explicit user override,
 * then the active session directory, then sibling sessions on the same server.
 * @param {BridgeSession | null | undefined} session
 * @param {ReadonlyArray<BridgeSession> | null | undefined} sessionsList
 * @param {string | undefined} explicitWorkspacePath
 * @returns {{ readonly workspacePath: string | null, readonly availableWorkspaces: string[] }}
 */
function collectAvailableWorkspaces(session, sessionsList, explicitWorkspacePath) {
    /** @type {string[]} */
    const seen = [];
    /** @param {unknown} value */
    function push(value) {
        if (typeof value !== "string") return;
        const trimmed = value.trim();
        if (trimmed !== "" && seen.indexOf(trimmed) === -1) {
            seen.push(trimmed);
        }
    }

    push(explicitWorkspacePath);
    if (session) {
        push(session.directory);
    }

    if (Array.isArray(sessionsList)) {
        const targetServer = session && session.serverId ? session.serverId : null;
        for (let i = 0; i < sessionsList.length; i += 1) {
            const candidate = sessionsList[i];
            if (!candidate || typeof candidate !== "object") continue;
            if (targetServer && candidate.serverId && candidate.serverId !== targetServer) {
                continue;
            }
            push(candidate.directory);
        }
    }

    return {
        workspacePath: seen.length > 0 ? seen[0] : null,
        availableWorkspaces: seen,
    };
}

/**
 * Build an MCP Apps `hostContext` snapshot directly from Rune's native `Theme`
 * service so light/dark mode and custom user theme JSON files sync live.
 * @param {{ readonly theme: BridgeThemeLike, readonly visible: boolean }} input
 * @returns {Record<string, any>}
 */
function buildRuneHostContext(input) {
    /** @type {Record<string, string>} */
    const variables = {};
    const theme = input.theme;

    for (let i = 0; i < RUNE_THEME_TOKEN_MAP.length; i += 1) {
        const pair = RUNE_THEME_TOKEN_MAP[i];
        const cssVar = pair[0];
        const token = pair[1];
        try {
            const resolved = theme.Resolve(token);
            if (typeof resolved === "string" && resolved.trim() !== "") {
                variables[cssVar] = resolved.trim();
            }
        } catch (_) {
            // Skip any token unavailable on an older or custom theme.
        }
    }

    try {
        const sans = theme.Font("sans");
        if (typeof sans === "string" && sans.trim() !== "") {
            variables["--font-sans"] = sans.trim();
        }
    } catch (_) {}

    try {
        const mono = theme.Font("mono");
        if (typeof mono === "string" && mono.trim() !== "") {
            variables["--font-mono"] = mono.trim();
        }
    } catch (_) {}

    /** @type {Record<string, any>} */
    const ctx = {
        theme: theme.IsDark() ? "dark" : "light",
        platform: "desktop",
        breadboardVisible: Boolean(input.visible),
        breadboardHost: {
            openFile: true,
            copyText: true,
        },
    };
    if (Object.keys(variables).length > 0) {
        ctx.styles = { variables };
    }
    return ctx;
}

/**
 * @param {any} value
 */
function okToolResult(value) {
    return {
        content: [],
        structuredContent:
            value && typeof value === "object"
                ? value
                : { value },
    };
}

/**
 * @param {string} message
 */
function errorToolResult(message) {
    return {
        isError: true,
        content: [{ type: "text", text: message }],
    };
}

/**
 * Create a JSON-RPC 2.0 MCP Apps host controller speaking over Rune's
 * `Embeds.PostMessage` / `Embeds.Message` channel.
 * @param {RuneEmbedBridgeDeps} deps
 */
function createEmbedBridgeController(deps) {
    let initialized = false;
    /** @type {string | undefined} */
    let overrideWorkspacePath = undefined;
    /** @type {string | undefined} */
    let lastSessionDirectory = undefined;

    /**
     * @param {string} message
     */
    function reportError(message) {
        if (deps.onError) {
            try {
                deps.onError(message);
            } catch (_) {}
        }
    }

    /**
     * @param {string | number} id
     * @param {any} result
     */
    function replyResult(id, result) {
        const delivered = deps.postMessage({
            jsonrpc: "2.0",
            id,
            result,
        });
        if (delivered === false) {
            const msg = "OpenCode Embeds.PostMessage rejected reply payload (payload too large or embed closed).";
            reportError(`replyResult(id=${String(id)}): ${msg}`);
            deps.postMessage({
                jsonrpc: "2.0",
                id,
                error: { code: -32603, message: msg },
            });
        }
    }

    /**
     * @param {string | number} id
     * @param {number} code
     * @param {string} message
     */
    function replyError(id, code, message) {
        deps.postMessage({
            jsonrpc: "2.0",
            id,
            error: { code, message },
        });
    }

    /**
     * @param {string} method
     * @param {any} params
     */
    function sendNotification(method, params) {
        deps.postMessage({
            jsonrpc: "2.0",
            method,
            params,
        });
    }

    function currentHostContext() {
        return buildRuneHostContext({
            theme: deps.getTheme(),
            visible: deps.isVisible(),
        });
    }

    function sendHostReady() {
        /** @type {Record<string, boolean>} */
        const payload = {};
        payload[BREADBOARD_EMBED_HOST_READY_KEY] = true;
        return deps.postMessage(payload);
    }

    function pushHostContext() {
        if (!initialized) return false;
        sendNotification("ui/notifications/host-context-changed", currentHostContext());
        return true;
    }

    /**
     * @param {string | undefined} [explicitWorkspacePath]
     */
    function pushWorkspaceUpdate(explicitWorkspacePath) {
        if (!initialized) return false;
        const session = deps.getSession();
        const sessionDir = session && session.directory ? session.directory : undefined;
        if (sessionDir !== lastSessionDirectory) {
            lastSessionDirectory = sessionDir;
            if (!explicitWorkspacePath) {
                overrideWorkspacePath = undefined;
            }
        }
        const sessionsList = deps.listSessions ? deps.listSessions() : [];
        const resolved = collectAvailableWorkspaces(
            session,
            sessionsList,
            explicitWorkspacePath || overrideWorkspacePath,
        );
        sendNotification("ui/notifications/tool-result", okToolResult(resolved));
        return true;
    }

    function reset() {
        initialized = false;
    }

    function isInitialized() {
        return initialized;
    }

    /**
     * @param {any} params
     */
    async function handleToolCall(params) {
        const name = params && typeof params.name === "string" ? params.name : "";
        /** @type {Record<string, any>} */
        const args = params && params.arguments && typeof params.arguments === "object"
            ? params.arguments
            : {};
        const session = deps.getSession();

        if (name === "breadboard_app_resolve_workspaces") {
            const explicit =
                typeof args.workspacePath === "string" && args.workspacePath.trim() !== ""
                    ? args.workspacePath.trim()
                    : undefined;
            if (explicit) {
                overrideWorkspacePath = explicit;
            }
            lastSessionDirectory = session && session.directory ? session.directory : undefined;
            const sessionsList = deps.listSessions ? deps.listSessions() : [];
            return okToolResult(
                collectAvailableWorkspaces(session, sessionsList, explicit || overrideWorkspacePath),
            );
        }

        const endpoint = BREADBOARD_APP_TOOL_TO_RPC_ENDPOINT[name];
        if (!endpoint) {
            return errorToolResult(`Unknown Breadboard app tool: ${name}`);
        }

        try {
            /** @type {{ server?: string, directory?: string, timeout: number }} */
            const reqOpts = { timeout: DEFAULT_RPC_TIMEOUT_SECONDS };
            if (session && session.serverId) reqOpts.server = session.serverId;
            if (session && session.directory) reqOpts.directory = session.directory;
            const res = await deps.callRpc("breadboard", "dispatch", { endpoint, payload: args }, reqOpts);
            const output = unwrapRpcOutput(res);
            const data =
                output && typeof output === "object" && Object.prototype.hasOwnProperty.call(output, "data")
                    ? output.data
                    : output;
            return okToolResult(data);
        } catch (err) {
            const msg = extractErrorMessage(err);
            reportError(`tool "${name}" (endpoint=${endpoint}) failed: ${msg}`);
            return errorToolResult(msg);
        }
    }

    /**
     * @param {any} params
     */
    async function handleUiMessage(params) {
        const text = extractMessageText(params ? params.content : null);
        if (text === "") {
            return { isError: true };
        }
        const session = deps.getSession();
        if (!session || !session.id) {
            return { isError: true };
        }
        try {
            const res = await deps.sendPrompt(session, text);
            return res && res.ok ? {} : { isError: true };
        } catch (_) {
            return { isError: true };
        }
    }

    /**
     * @param {string | number} id
     * @param {string} method
     * @param {any} params
     */
    async function handleRequest(id, method, params) {
        if (method === "ui/initialize") {
            const protocolVersion =
                params && typeof params.protocolVersion === "string" && params.protocolVersion !== ""
                    ? params.protocolVersion
                    : DEFAULT_MCP_APP_PROTOCOL_VERSION;
            replyResult(id, {
                protocolVersion,
                hostInfo: OPENCODE_BRIDGE_HOST_INFO,
                hostCapabilities: {
                    serverTools: {},
                    message: {},
                },
                hostContext: currentHostContext(),
            });
            return;
        }

        if (method === "tools/call") {
            const result = await handleToolCall(params);
            replyResult(id, result);
            return;
        }

        if (method === "ui/message") {
            const result = await handleUiMessage(params);
            replyResult(id, result);
            return;
        }

        if (method === BREADBOARD_BRIDGE_METHODS.openFile) {
            const rawPath =
                params && typeof params.filePath === "string" ? params.filePath.trim() : "";
            if (rawPath === "") {
                replyResult(id, { opened: false, error: "Missing filePath." });
                return;
            }
            const session = deps.getSession();
            if (!session || !session.id) {
                replyResult(id, { opened: false, error: "No active OpenCode session." });
                return;
            }
            const rawWorkspace =
                params && typeof params.workspacePath === "string" ? params.workspacePath.trim() : "";
            const isAbsolute = rawPath.startsWith("/") || /^[A-Za-z]:[\\/]/.test(rawPath);
            const targetPath =
                !isAbsolute &&
                rawWorkspace !== "" &&
                session.directory &&
                rawWorkspace !== session.directory
                    ? `${rawWorkspace.replace(/[\\/]+$/, "")}/${rawPath.replace(/^[\\/]+/, "")}`
                    : rawPath;
            const rawLine = params ? params.line : undefined;
            const line =
                typeof rawLine === "number" && Number.isInteger(rawLine) && rawLine >= 1
                    ? rawLine
                    : undefined;
            try {
                const outcome = deps.openFile(session, targetPath, line);
                replyResult(id, outcome && outcome.opened ? { opened: true } : {
                    opened: false,
                    error: (outcome && outcome.error) || "Could not open file in OpenCode.",
                });
            } catch (err) {
                replyResult(id, { opened: false, error: extractErrorMessage(err) });
            }
            return;
        }

        if (method === BREADBOARD_BRIDGE_METHODS.copyText) {
            const text = params && typeof params.text === "string" ? params.text : "";
            if (text === "") {
                replyResult(id, { copied: false });
                return;
            }
            try {
                const copied = Boolean(deps.copyText(text));
                replyResult(id, { copied });
            } catch (_) {
                replyResult(id, { copied: false });
            }
            return;
        }

        replyError(id, -32601, `Method not found: ${method}`);
    }

    /**
     * Dispatch a single inbound payload received from `Embeds.Message`.
     * @param {any} payload
     * @returns {Promise<void>}
     */
    async function handleMessage(payload) {
        if (!payload || typeof payload !== "object" || payload.jsonrpc !== "2.0") {
            return;
        }
        const method = typeof payload.method === "string" ? payload.method : "";
        const hasId = payload.id !== undefined && payload.id !== null;

        if (!hasId) {
            if (method === "ui/notifications/initialized") {
                initialized = true;
                if (deps.onInitialized) {
                    deps.onInitialized();
                }
                pushHostContext();
                pushWorkspaceUpdate();
            }
            return;
        }

        try {
            await handleRequest(payload.id, method, payload.params);
        } catch (err) {
            const msg = extractErrorMessage(err);
            reportError(`request "${method}" (id=${String(payload.id)}) threw: ${msg}`);
            replyError(payload.id, -32603, msg);
        }
    }

    return {
        handleMessage,
        isInitialized,
        reset,
        sendHostReady,
        pushHostContext,
        pushWorkspaceUpdate,
    };
}

module.exports = {
    OPENCODE_BRIDGE_HOST_INFO,
    DEFAULT_MCP_APP_PROTOCOL_VERSION,
    DEFAULT_RPC_TIMEOUT_SECONDS,
    BREADBOARD_EMBED_HOST_READY_KEY,
    BREADBOARD_BRIDGE_METHODS,
    BREADBOARD_APP_TOOL_TO_RPC_ENDPOINT,
    RUNE_THEME_TOKEN_MAP,
    extractErrorMessage,
    extractServerError,
    unwrapRpcOutput,
    extractMessageText,
    collectAvailableWorkspaces,
    buildRuneHostContext,
    createEmbedBridgeController,
};
