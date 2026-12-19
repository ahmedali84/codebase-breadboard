import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BreadboardService,
  BreadboardServiceError,
  DEFAULT_SUMMARY_MAX_EDGES,
  MAX_SUMMARY_EDGES,
  type BreadboardEngineOptions,
  type BreadboardRpcPayload,
} from '@breadboard/core';
import {
  ChunkTransferStore,
  utf8ByteLength,
} from '@breadboard/mcp-app/chunking';
import { Plugin } from '@opencode/plugin';
import {
  BREADBOARD_OPENCODE_PLUGIN_ID,
  BreadboardOpenCodeRpc,
  type BreadboardAppHtmlOutput,
  type BreadboardRpcDispatchInput,
  type BreadboardRpcDispatchOutput,
} from './rpc.js';
import { resolveOpencodeDataRoot } from './storage-root.js';

export { BREADBOARD_OPENCODE_PLUGIN_ID, BreadboardOpenCodeRpc } from './rpc.js';
export { resolveOpencodeDataRoot } from './storage-root.js';

/**
 * Rune-tuned chunking thresholds for OpenCode Desktop `ui.embed` replies.
 *
 * Every RPC response crosses `Server.RpcAsync` (which materializes both `json`
 * and `text` in Psychoscript's 64 MiB heap / 250 ms slice VM), `Embeds.PostMessage`
 * (`Data::from_val` capped at `65_536` values and `1 MiB` serialized JSON), and
 * CDP `Runtime.evaluate` JSON escaping. Keeping inline replies `<= 96 KiB` keeps
 * small status/UI-state calls single-roundtrip while sending full projected graphs
 * as flat 5-field chunk envelopes (`~110 KiB` JSON per frame).
 */
export const OPENCODE_MAX_INLINE_PAYLOAD_BYTES = 96 * 1024;
export const OPENCODE_CHUNK_SIZE_BYTES = 96 * 1024;
const OPENCODE_CHUNK_TTL_MS = 120_000;
const OPENCODE_MAX_STORED_TRANSFERS = 64;

export interface BreadboardOpenCodeServerOverrides {
  /** Override the isolated data directory (useful in tests). */
  readonly dataRoot?: BreadboardEngineOptions['dataRoot'];
  /** Override CBM/Git environment detection (useful in tests). */
  readonly detectEnvironment?: BreadboardEngineOptions['detectEnvironment'];
  /** Override single-file MCP App HTML loading (useful in tests). */
  readonly loadAppHtml?: () => string;
  /**
   * Maximum serialized UTF-8 payload bytes returned inline by `dispatch` before
   * switching to chunked transfer (default 96 KiB for Rune `ui.embed` headroom).
   */
  readonly maxInlinePayloadBytes?: number;
  /** Maximum UTF-8 bytes per chunk when splitting large payloads (default 96 KiB). */
  readonly chunkSizeBytes?: number;
}

function defaultLoadOpencodeAppHtml(): string {
  const candidates = [
    process.env.BREADBOARD_OPENCODE_APP_HTML?.trim(),
    process.env.BREADBOARD_APP_HTML?.trim(),
    join(dirname(fileURLToPath(import.meta.url)), 'app.html'),
  ].filter((value): value is string => Boolean(value));

  for (const filePath of candidates) {
    if (existsSync(filePath)) {
      return readFileSync(filePath, 'utf-8');
    }
  }

  throw new Error(
    `Breadboard OpenCode UI bundle (app.html) not found. Checked: ${candidates.join(', ')}. Run "bun run build:opencode".`,
  );
}

function resolveToolWorkspace(input: unknown, fallbackDirectory: string): string {
  const explicit =
    input && typeof input === 'object' && typeof (input as { workspacePath?: unknown }).workspacePath === 'string'
      ? (input as { workspacePath: string }).workspacePath.trim()
      : '';
  return explicit || fallbackDirectory;
}

function formatServiceError(err: unknown): Error {
  if (err instanceof BreadboardServiceError) {
    return new Error(`${err.code}: ${err.message}`);
  }
  return err instanceof Error ? err : new Error(String(err));
}

export function createBreadboardOpenCodePlugin(
  overrides: BreadboardOpenCodeServerOverrides = {},
): Plugin.Plugin {
  return Plugin.define({
    id: BREADBOARD_OPENCODE_PLUGIN_ID,
    async setup(ctx) {
      const dataRoot =
        overrides.dataRoot ??
        resolveOpencodeDataRoot(ctx.options as Readonly<Record<string, unknown>> | undefined);

      const service = new BreadboardService({
        dataRoot,
        detectEnvironment: overrides.detectEnvironment,
      });

      const maxInlinePayloadBytes = Math.max(
        64,
        Math.trunc(overrides.maxInlinePayloadBytes ?? OPENCODE_MAX_INLINE_PAYLOAD_BYTES),
      );
      const chunkSizeBytes = Math.max(
        32,
        Math.trunc(overrides.chunkSizeBytes ?? OPENCODE_CHUNK_SIZE_BYTES),
      );
      const chunkStore = new ChunkTransferStore({
        ttlMs: OPENCODE_CHUNK_TTL_MS,
        maxTransfers: OPENCODE_MAX_STORED_TRANSFERS,
        createTransferId: () => randomUUID(),
      });

      const maybeChunkDispatchData = (value: unknown): unknown => {
        if (value === undefined || value === null || typeof value !== 'object') {
          return value;
        }
        const serialized = JSON.stringify(value);
        if (utf8ByteLength(serialized) <= maxInlinePayloadBytes) {
          return value;
        }
        return chunkStore.create(serialized, chunkSizeBytes);
      };

      const loadHtml = overrides.loadAppHtml ?? defaultLoadOpencodeAppHtml;
      let cachedHtml: string | null = null;
      const getAppHtml = (): string => {
        if (cachedHtml === null) {
          cachedHtml = loadHtml();
        }
        return cachedHtml;
      };

      const rpcRegistration = await ctx.rpc.register(BreadboardOpenCodeRpc, {
        async appHtml(): Promise<BreadboardAppHtmlOutput> {
          return { html: getAppHtml() };
        },
        async dispatch(rawInput, callCtx) {
          const input = (rawInput ?? {}) as BreadboardRpcDispatchInput;
          const endpoint = typeof input.endpoint === 'string' ? input.endpoint.trim() : '';
          const payload = (input.payload ?? {}) as BreadboardRpcPayload & {
            force?: boolean;
            transferId?: unknown;
            chunkIndex?: unknown;
          };

          if (!endpoint) {
            return callCtx.error('service_error', 'RPC endpoint is required.', {
              code: 'invalid_request',
              status: 400,
            });
          }

          try {
            if (endpoint === 'readChunk') {
              const transferId = typeof payload.transferId === 'string' ? payload.transferId : '';
              const chunkIndex = typeof payload.chunkIndex === 'number' ? payload.chunkIndex : -1;
              const chunk = chunkStore.read(transferId, chunkIndex);
              if (!chunk) {
                return callCtx.error(
                  'service_error',
                  'Chunked response expired or was not found. Retry the request.',
                  { code: 'chunk_not_found', status: 410 },
                );
              }
              return { data: chunk } satisfies BreadboardRpcDispatchOutput;
            }
            if (endpoint === 'checkEnvironment') {
              const data = await service.checkEnvironment(Boolean(payload.force));
              return { data: maybeChunkDispatchData(data) } satisfies BreadboardRpcDispatchOutput;
            }
            const data = await service.dispatchRpc(endpoint, payload);
            return { data: maybeChunkDispatchData(data) } satisfies BreadboardRpcDispatchOutput;
          } catch (err) {
            if (err instanceof BreadboardServiceError) {
              return callCtx.error('service_error', err.message, {
                code: err.code,
                status: err.status,
              });
            }
            return callCtx.error(
              'service_error',
              err instanceof Error ? err.message : String(err),
              { code: 'internal_error', status: 500 },
            );
          }
        },
      });

      const toolRegistration = await ctx.tool.transform((editor) => {
        editor.add({
          name: 'breadboard_index',
          description:
            'Inspect or refresh the managed Breadboard directed CBM code graph index for the current workspace (or an explicit workspacePath).',
          input: {
            type: 'object',
            properties: {
              action: {
                type: 'string',
                enum: ['status', 'refresh'],
                description:
                  '"status" reads current index state (auto-indexing on first use); "refresh" forces a fresh AST index.',
              },
              workspacePath: {
                type: 'string',
                description:
                  'Optional absolute workspace directory. Defaults to the active OpenCode workspace directory.',
              },
            },
            required: ['action'],
          },
          async execute(rawInput) {
            try {
              const input = (rawInput ?? {}) as { action?: 'status' | 'refresh'; workspacePath?: string };
              const workspacePath = resolveToolWorkspace(input, ctx.location.directory);
              const value = await service.toolIndex({
                action: input.action ?? 'status',
                workspacePath,
              });
              return {
                content: value.summaryText,
                metadata: {
                  workspacePath: value.workspacePath,
                  status: value.status,
                  fileCount: value.stats?.fileCount ?? 0,
                  edgeCount: value.stats?.edgeCount ?? 0,
                },
              };
            } catch (err) {
              throw formatServiceError(err);
            }
          },
        });

        editor.add({
          name: 'breadboard_graph_summary',
          description:
            'Inspect the indexed Breadboard code graph (file pins, wire degrees, optional symbols, file-to-file edges, Git HEAD, and saved custom community schemes). Call this before saving or refreshing a custom community scheme so every file path is exact.',
          input: {
            type: 'object',
            properties: {
              workspacePath: {
                type: 'string',
                description:
                  'Optional absolute workspace directory. Defaults to the active OpenCode workspace directory.',
              },
              pathPrefix: {
                type: 'string',
                description:
                  'Optional workspace-relative path prefix to narrow the returned files/edges.',
              },
              includeSymbols: {
                type: 'boolean',
                description: 'When true, include up to 12 top declarations per file (default false).',
              },
              includeEdges: {
                type: 'boolean',
                description: 'When true (default), include compact file-to-file dependency edges.',
              },
              maxEdges: {
                type: 'number',
                description: `Maximum dependency edges to return (default ${DEFAULT_SUMMARY_MAX_EDGES}, max ${MAX_SUMMARY_EDGES}).`,
              },
            },
          },
          async execute(rawInput) {
            try {
              const input = (rawInput ?? {}) as {
                workspacePath?: string;
                pathPrefix?: string;
                includeSymbols?: boolean;
                includeEdges?: boolean;
                maxEdges?: number;
              };
              const workspacePath = resolveToolWorkspace(input, ctx.location.directory);
              const value = await service.toolGraphSummary({
                workspacePath,
                pathPrefix: input.pathPrefix,
                includeSymbols: input.includeSymbols,
                includeEdges: input.includeEdges,
                maxEdges: input.maxEdges,
              });
              return {
                content: value.summaryText,
                metadata: {
                  workspacePath: value.workspacePath,
                  status: value.status,
                  activeLensId: value.activeLensId,
                  fileCount: value.fileCount,
                  edgeCount: value.edgeCount,
                },
              };
            } catch (err) {
              throw formatServiceError(err);
            }
          },
        });

        editor.add({
          name: 'breadboard_save_community_scheme',
          description:
            'Create or update a saved custom community scheme for Breadboard. Assigns workspace code files to named colored communities, stores the reusable prompt for 1-click Refresh when files go stale, and activates the lens immediately by default.',
          input: {
            type: 'object',
            properties: {
              id: {
                type: 'string',
                description:
                  'Optional slug id (e.g. "mvc"). Omit to auto-generate from name; pass an existing id to update that scheme in place.',
              },
              name: {
                type: 'string',
                description:
                  'Short human-readable lens name shown in the Breadboard Legend (e.g. "MVC Layers").',
              },
              prompt: {
                type: 'string',
                description:
                  'The sorting instructions / user prompt saved with this scheme so the Refresh button can re-run it later.',
              },
              description: {
                type: 'string',
                description: 'Optional concise 1-line summary of the grouping logic.',
              },
              communities: {
                type: 'array',
                description: 'Ordered list of community definitions.',
                items: {
                  type: 'object',
                  properties: {
                    key: { type: 'string' },
                    label: { type: 'string' },
                    color: { type: 'string' },
                    description: { type: 'string' },
                  },
                  required: ['label'],
                },
              },
              assignments: {
                type: 'object',
                description: 'Map of workspace-relative POSIX file path -> community key.',
                additionalProperties: { type: 'string' },
              },
              fallbackCommunity: {
                type: ['string', 'null'],
                description:
                  'Optional community key assigned to indexed files not listed in assignments (otherwise they appear as Unassigned).',
              },
              activate: {
                type: 'boolean',
                description:
                  'When true (default), activate this lens in the Breadboard side panel right away.',
              },
              workspacePath: {
                type: 'string',
                description:
                  'Optional absolute workspace directory. Defaults to the active OpenCode workspace directory.',
              },
            },
            required: ['name', 'communities', 'assignments'],
          },
          async execute(rawInput) {
            try {
              const input = (rawInput ?? {}) as {
                id?: string;
                name: string;
                prompt?: string;
                description?: string;
                communities: Array<{
                  key?: string;
                  label: string;
                  color?: string;
                  description?: string;
                }>;
                assignments: Record<string, string>;
                fallbackCommunity?: string | null;
                activate?: boolean;
                workspacePath?: string;
              };
              const workspacePath = resolveToolWorkspace(input, ctx.location.directory);
              const value = await service.toolSaveCommunityScheme({
                workspacePath,
                id: input.id,
                name: input.name,
                prompt: input.prompt,
                description: input.description,
                communities: input.communities,
                assignments: input.assignments,
                fallbackCommunity: input.fallbackCommunity,
                activate: input.activate,
              });
              return {
                content: value.summaryText,
                metadata: {
                  workspacePath: value.workspacePath,
                  schemeId: value.id,
                  lensId: value.lensId,
                  activated: value.activated,
                },
              };
            } catch (err) {
              throw formatServiceError(err);
            }
          },
        });

        editor.add({
          name: 'breadboard_manage_community_schemes',
          description:
            'List, activate, or delete saved Breadboard custom community schemes (or switch to a built-in lens: coupling, role, recency, off).',
          input: {
            type: 'object',
            properties: {
              action: {
                type: 'string',
                enum: ['list', 'activate', 'delete'],
                description:
                  '"list" shows saved schemes; "activate" switches the active lens; "delete" removes a custom scheme.',
              },
              id: {
                type: 'string',
                description:
                  'Scheme id or lens id (e.g. "mvc", "custom:mvc", or built-in "coupling" | "role" | "recency" | "off" for activate).',
              },
              workspacePath: {
                type: 'string',
                description:
                  'Optional absolute workspace directory. Defaults to the active OpenCode workspace directory.',
              },
            },
            required: ['action'],
          },
          async execute(rawInput) {
            try {
              const input = (rawInput ?? {}) as {
                action?: 'list' | 'activate' | 'delete';
                id?: string;
                workspacePath?: string;
              };
              const workspacePath = resolveToolWorkspace(input, ctx.location.directory);
              const value = service.toolManageCommunitySchemes({
                workspacePath,
                action: input.action ?? 'list',
                id: input.id,
              });
              return {
                content: value.summaryText,
                metadata: {
                  workspacePath: value.workspacePath,
                  action: value.action,
                  activeLensId: value.activeLensId,
                  deleted: value.deleted,
                },
              };
            } catch (err) {
              throw formatServiceError(err);
            }
          },
        });
      });

      return async () => {
        chunkStore.clear();
        service.dispose();
        await Promise.allSettled([rpcRegistration.dispose(), toolRegistration.dispose()]);
      };
    },
  });
}

export default createBreadboardOpenCodePlugin();
