import type {
  AppBridge,
  McpUiMessageRequest,
  McpUiMessageResult,
} from '@modelcontextprotocol/ext-apps/app-bridge';
import type { MountedSession, SessionScreen } from '@opencode/plugin/gui';
import {
  BREADBOARD_APP_TOOL_TO_RPC_ENDPOINT,
  BREADBOARD_BRIDGE_METHODS,
  type BreadboardBridgeHostContext,
  type BreadboardCopyTextRequestParams,
  type BreadboardOpenFileRequestParams,
} from '@breadboard/mcp-app/bridge';
import {
  BreadboardOpenCodeRpc,
  type BreadboardRpcDispatchOutput,
} from './rpc.js';

export const OPENCODE_BRIDGE_HOST_INFO = {
  name: 'opencode-breadboard-bridge',
  version: '0.1.0',
} as const;

export interface OpenCodeBridgeSession {
  readonly id: string;
  readonly key: string;
  readonly directory: string;
  readonly location: MountedSession['location'];
  readonly project?: MountedSession['project'];
  readonly listedProject?: MountedSession['listedProject'];
  readonly server: {
    readonly id: string;
    readonly client: MountedSession['server']['client'];
  };
}

export interface OpenCodeBridgeDeps {
  readonly getSession: () => OpenCodeBridgeSession;
  readonly getScreen: () => SessionScreen;
  readonly openLink: (input: {
    readonly href: string;
    readonly session: OpenCodeBridgeSession;
    readonly exact: true;
  }) => boolean;
  readonly openLayoutTab: (key: string, session: OpenCodeBridgeSession) => void;
  readonly copyText: (text: string) => Promise<void>;
}

export function extractRpcErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (err && typeof err === 'object') {
    const record = err as { readonly message?: unknown; readonly type?: unknown };
    if (typeof record.message === 'string' && record.message.trim()) {
      return record.message.trim();
    }
    if (typeof record.type === 'string' && record.type.trim()) {
      return record.type.trim();
    }
  }
  return String(err);
}

export function extractMessageText(content: McpUiMessageRequest['params']['content']): string {
  const parts: string[] = [];
  for (const block of content ?? []) {
    if (block && block.type === 'text' && typeof block.text === 'string') {
      const trimmed = block.text.trim();
      if (trimmed) parts.push(trimmed);
    }
  }
  return parts.join('\n\n');
}

export function collectAvailableWorkspaces(
  session: OpenCodeBridgeSession,
  explicitWorkspacePath?: string,
): {
  readonly workspacePath: string | null;
  readonly availableWorkspaces: readonly string[];
} {
  const seen: string[] = [];
  const push = (value: unknown) => {
    if (typeof value !== 'string') return;
    const trimmed = value.trim();
    if (trimmed && !seen.includes(trimmed)) {
      seen.push(trimmed);
    }
  };

  push(explicitWorkspacePath);
  push(session.directory);
  push(session.listedProject?.worktree);
  push(session.project?.worktree);
  if (Array.isArray(session.project?.worktrees)) {
    for (const wt of session.project.worktrees) {
      if (typeof wt === 'string') {
        push(wt);
      } else if (wt && typeof wt === 'object') {
        push((wt as { readonly directory?: unknown }).directory);
      }
    }
  }

  return {
    workspacePath: seen[0] ?? null,
    availableWorkspaces: seen,
  };
}

function readFirstCssVar(style: CSSStyleDeclaration, names: readonly string[]): string | undefined {
  for (const name of names) {
    const value = style.getPropertyValue(name).trim();
    if (value) return value;
  }
  return undefined;
}

/**
 * Build an MCP Apps `hostContext` snapshot reflecting OpenCode Desktop's live
 * appearance mode, mono font, optional theme CSS variables, and panel visibility.
 */
export function buildOpenCodeHostContext(input: {
  readonly mode: 'light' | 'dark';
  readonly monoFont?: string;
  readonly visible: boolean;
  readonly documentRef?: Document | null;
}): BreadboardBridgeHostContext {
  const variables: Record<string, string> = {};

  const doc = input.documentRef ?? (typeof document !== 'undefined' ? document : null);
  if (doc && typeof getComputedStyle === 'function' && doc.documentElement) {
    const rootStyle = getComputedStyle(doc.documentElement);
    const bodyStyle = doc.body ? getComputedStyle(doc.body) : null;

    const assign = (target: string, candidates: readonly string[], fallbackValue?: string) => {
      const found = readFirstCssVar(rootStyle, candidates);
      if (found) {
        variables[target] = found;
      } else if (fallbackValue && fallbackValue !== 'rgba(0, 0, 0, 0)' && fallbackValue !== 'transparent') {
        variables[target] = fallbackValue;
      }
    };

    assign(
      '--color-background-primary',
      ['--background-base', '--surface-base', '--color-background-primary'],
      bodyStyle?.backgroundColor,
    );
    assign('--color-background-secondary', [
      '--surface-raised-base',
      '--background-weak',
      '--surface-weak',
      '--color-background-secondary',
    ]);
    assign('--color-background-tertiary', [
      '--surface-raised-stronger-non-alpha',
      '--surface-strong',
      '--background-strong',
      '--color-background-tertiary',
    ]);
    assign('--color-border-primary', [
      '--border-weak-base',
      '--border-base',
      '--color-border-primary',
    ]);
    assign('--color-border-secondary', [
      '--border-strong-base',
      '--border-base',
      '--color-border-secondary',
    ]);
    assign(
      '--color-text-primary',
      ['--text-strong', '--text-base', '--color-text-primary'],
      bodyStyle?.color,
    );
    assign('--color-text-secondary', ['--text-base', '--text-weak', '--color-text-secondary']);
    assign('--color-text-tertiary', ['--text-weak', '--text-weaker', '--color-text-tertiary']);
    assign('--color-ring-primary', [
      '--text-interactive-base',
      '--button-primary-base',
      '--border-selected',
      '--color-ring-primary',
    ]);
    assign(
      '--font-sans',
      ['--font-family-sans', '--font-sans'],
      bodyStyle?.fontFamily,
    );
  }

  if (input.monoFont && input.monoFont.trim()) {
    variables['--font-mono'] = input.monoFont.trim();
  }

  return {
    theme: input.mode,
    platform: 'desktop',
    breadboardVisible: input.visible,
    breadboardHost: {
      openFile: true,
      copyText: true,
    },
    ...(Object.keys(variables).length > 0 ? { styles: { variables } } : {}),
  };
}

function okToolResult(value: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(value) }],
    structuredContent:
      value && typeof value === 'object' ? (value as Record<string, unknown>) : { value },
  };
}

function errorToolResult(message: string) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: message }],
  };
}

function resolveRpcLocation(session: OpenCodeBridgeSession): { readonly directory?: string } | undefined {
  if (session.location) return session.location;
  if (session.directory) return { directory: session.directory };
  return undefined;
}

/**
 * Attach Breadboard tool, chat-prompt, open-file, and clipboard handlers onto
 * an MCP Apps `AppBridge` instance backed by OpenCode's plugin RPC & GUI APIs.
 */
export function attachOpenCodeBridgeHandlers(
  bridge: AppBridge,
  deps: OpenCodeBridgeDeps,
): {
  readonly pushWorkspaceUpdate: (explicitWorkspacePath?: string) => Promise<void>;
} {
  let overrideWorkspacePath: string | undefined;
  let lastSessionDirectory: string | undefined;

  const pushWorkspaceUpdate = async (explicitWorkspacePath?: string): Promise<void> => {
    const session = deps.getSession();
    if (session.directory !== lastSessionDirectory) {
      lastSessionDirectory = session.directory;
      if (!explicitWorkspacePath) {
        overrideWorkspacePath = undefined;
      }
    }
    const resolved = collectAvailableWorkspaces(
      session,
      explicitWorkspacePath ?? overrideWorkspacePath,
    );
    await bridge.sendToolResult(okToolResult(resolved));
  };

  bridge.oncalltool = async (params, extra) => {
    const session = deps.getSession();
    const args = (params.arguments ?? {}) as Record<string, unknown>;

    if (params.name === 'breadboard_app_resolve_workspaces') {
      const explicit =
        typeof args.workspacePath === 'string' && args.workspacePath.trim()
          ? args.workspacePath.trim()
          : undefined;
      if (explicit) {
        overrideWorkspacePath = explicit;
      }
      lastSessionDirectory = session.directory;
      return okToolResult(
        collectAvailableWorkspaces(session, explicit ?? overrideWorkspacePath),
      );
    }

    const endpoint = BREADBOARD_APP_TOOL_TO_RPC_ENDPOINT[params.name];
    if (!endpoint) {
      return errorToolResult(`Unknown Breadboard app tool: ${params.name}`);
    }

    try {
      const rpc = session.server.client.rpc(BreadboardOpenCodeRpc);
      const result = (await rpc.dispatch(
        { endpoint, payload: args },
        {
          location: resolveRpcLocation(session),
          signal: extra.signal,
        },
      )) as BreadboardRpcDispatchOutput;
      return okToolResult(result.data);
    } catch (err) {
      return errorToolResult(extractRpcErrorMessage(err));
    }
  };

  bridge.onmessage = async (params, extra): Promise<McpUiMessageResult> => {
    const text = extractMessageText(params.content);
    if (!text) {
      return { isError: true };
    }

    const session = deps.getSession();
    if (!session.id) {
      return { isError: true };
    }

    try {
      await session.server.client.session.prompt(
        {
          sessionID: session.id,
          text,
        },
        { signal: extra.signal },
      );
      return {};
    } catch {
      return { isError: true };
    }
  };

  bridge.fallbackRequestHandler = async (request) => {
    if (request.method === BREADBOARD_BRIDGE_METHODS.openFile) {
      const params = (request.params ?? {}) as Partial<BreadboardOpenFileRequestParams>;
      const rawPath = typeof params.filePath === 'string' ? params.filePath.trim() : '';
      if (!rawPath) {
        return { opened: false, error: 'Missing filePath.' };
      }

      const session = deps.getSession();
      const screen = deps.getScreen();
      const resolved = screen.file.resolve(rawPath) || rawPath;

      if (typeof params.line === 'number' && Number.isInteger(params.line) && params.line >= 1) {
        screen.file.selection.set(resolved, { start: params.line, end: params.line });
      }

      const handled = deps.openLink({
        href: resolved,
        session,
        exact: true,
      });
      if (!handled) {
        deps.openLayoutTab(`file:${resolved}`, session);
      }

      return { opened: true };
    }

    if (request.method === BREADBOARD_BRIDGE_METHODS.copyText) {
      const params = (request.params ?? {}) as Partial<BreadboardCopyTextRequestParams>;
      const text = typeof params.text === 'string' ? params.text : '';
      if (!text) {
        return { copied: false };
      }
      try {
        await deps.copyText(text);
        return { copied: true };
      } catch {
        return { copied: false };
      }
    }

    throw Object.assign(new Error(`Method not found: ${request.method}`), { code: -32601 });
  };

  return { pushWorkspaceUpdate };
}
