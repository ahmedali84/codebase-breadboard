export type EditorPresetId =
  | 'auto'
  | 'antigravity'
  | 'cursor'
  | 'code'
  | 'zed'
  | 'subl'
  | 'idea'
  | 'webstorm'
  | 'system'
  | 'custom';

export interface DetectedEditor {
  readonly id: Exclude<EditorPresetId, 'auto' | 'custom'>;
  readonly label: string;
  readonly command: string;
  readonly available: boolean;
}

export interface StandaloneSettings {
  readonly editor: EditorPresetId;
  /** Used when `editor === 'custom'`, e.g. `code --goto {file}:{line}`. */
  readonly customEditorCommand: string;
  /** Auto-switch workspace when an MCP client touches another repository. */
  readonly followMcp: boolean;
  /** Debounced file watcher to refresh working-tree diffs automatically. */
  readonly liveDiffWatcher: boolean;
}

export interface WorkspaceSummary {
  readonly path: string;
  readonly name: string;
  readonly pinned: boolean;
  readonly lastOpenedAt: string | null;
  readonly lastIndexedAt: string | null;
  readonly detectedCodeFiles: number | null;
  readonly mcpActive: boolean;
  readonly mcpClientName: string | null;
  readonly mcpLastSeenAt: string | null;
}

export interface McpActivityRecord {
  readonly id: string;
  readonly timestamp: string;
  readonly tool: string;
  readonly transport: 'http' | 'stdio';
  readonly clientName: string | null;
  readonly workspacePath: string | null;
  readonly schemesChanged?: boolean;
  readonly activatedLensId?: string | null;
  readonly requestedView?: 'map' | 'diff';
  readonly focusRequested?: boolean;
}

export interface StandaloneServerInfo {
  readonly version: string;
  readonly url: string;
  readonly mcpHttpUrl: string;
  readonly cliPath: string;
  readonly dataRoot: string;
  readonly activeHttpSessions: number;
  readonly recentMcpActivity: readonly McpActivityRecord[];
  readonly detectedEditors: readonly DetectedEditor[];
  readonly settings: StandaloneSettings;
  readonly workspaces: readonly WorkspaceSummary[];
  readonly activeWorkspace: string | null;
}

export interface FsCompletionEntry {
  readonly path: string;
  readonly name: string;
  readonly isGitRepo: boolean;
}

export interface FsCompletionResponse {
  readonly prefix: string;
  readonly parentDir: string | null;
  readonly entries: readonly FsCompletionEntry[];
}

export type StandaloneSseEvent =
  | {
      readonly type: 'connected';
      readonly timestamp: string;
      readonly activeWorkspace: string | null;
    }
  | {
      readonly type: 'mcp-activity';
      readonly activity: McpActivityRecord;
      readonly activeHttpSessions: number;
    }
  | {
      readonly type: 'schemes-updated';
      readonly workspacePath: string;
      readonly activatedLensId: string | null;
    }
  | {
      readonly type: 'open-workspace';
      readonly workspacePath: string;
      readonly view?: 'map' | 'diff';
      readonly source: 'cli' | 'mcp';
      readonly clientName?: string | null;
    }
  | {
      readonly type: 'workspace-changed';
      readonly workspacePath: string;
      readonly changedPaths: readonly string[];
    }
  | {
      readonly type: 'workspaces-updated';
      readonly workspaces: readonly WorkspaceSummary[];
    }
  | {
      readonly type: 'settings-updated';
      readonly settings: StandaloneSettings;
    };
