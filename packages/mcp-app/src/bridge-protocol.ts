import type { McpUiHostContext } from '@modelcontextprotocol/ext-apps';

/**
 * Optional JSON-RPC extension methods handled by Breadboard-aware `AppBridge`
 * hosts (such as OpenCode Desktop) when embedding `app.html` in an iframe.
 *
 * Hosts that do not advertise `breadboardHost` in `hostContext` (such as
 * Antigravity) never receive these methods and continue using their native
 * MCP Apps protocol paths unchanged.
 */
export const BREADBOARD_BRIDGE_METHODS = {
  openFile: 'breadboard/open-file',
  copyText: 'breadboard/copy-text',
} as const;

/**
 * Mapping between Breadboard's app-only MCP tool names and `BreadboardService`
 * RPC endpoint names. Used by `AppBridge` hosts that forward tool calls over a
 * host-native RPC channel instead of a stdio MCP server.
 */
export const BREADBOARD_APP_TOOL_TO_RPC_ENDPOINT: Readonly<Record<string, string>> = {
  breadboard_app_check_environment: 'checkEnvironment',
  breadboard_app_get_workspace_state: 'getWorkspaceState',
  breadboard_app_refresh_workspace: 'refresh',
  breadboard_app_get_git_log: 'getGitLog',
  breadboard_app_get_git_recency: 'getGitRecency',
  breadboard_app_get_ui_state: 'getUiState',
  breadboard_app_save_ui_state: 'saveUiState',
  breadboard_app_get_community_schemes: 'getCommunitySchemes',
  breadboard_app_delete_community_scheme: 'deleteCommunityScheme',
};

export interface BreadboardBridgeHostCapabilities {
  /** Host handles `breadboard/open-file` with optional 1-based `line`. */
  readonly openFile?: boolean;
  /** Host handles `breadboard/copy-text` (bypasses sandboxed iframe clipboard limits). */
  readonly copyText?: boolean;
}

export interface BreadboardBridgeHostContext extends McpUiHostContext {
  /** Optional visibility hint for hosts whose side-panel tabs remain mounted while hidden. */
  readonly breadboardVisible?: boolean;
  /** Optional host-specific bridge capabilities advertised by a Breadboard `AppBridge` host. */
  readonly breadboardHost?: BreadboardBridgeHostCapabilities;
}

export interface BreadboardOpenFileRequestParams {
  readonly workspacePath: string;
  readonly filePath: string;
  readonly line?: number;
}

export interface BreadboardCopyTextRequestParams {
  readonly text: string;
}
