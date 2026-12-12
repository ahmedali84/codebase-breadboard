/**
 * Bounded-frame chunked transfer helpers for Breadboard's app-only MCP tools.
 *
 * Some MCP stdio hosts enforce a maximum inbound JSON-RPC line length. Large
 * workspaces can project graphs whose serialized JSON exceeds that limit,
 * which would terminate or poison the stdio transport if returned in a single
 * frame.
 *
 * When a serialized app-only payload exceeds `maxInlinePayloadBytes`, the
 * server stores the UTF-8-safe slices in a short-lived in-memory transfer
 * store and returns chunk `0` wrapped in a `BreadboardChunkEnvelope`. The
 * browser RPC client transparently fetches chunks `1..totalChunks-1` via
 * `breadboard_app_read_chunk` and reassembles the original payload.
 */

export const DEFAULT_MAX_INLINE_PAYLOAD_BYTES = 512 * 1024;
export const DEFAULT_CHUNK_SIZE_BYTES = 384 * 1024;
export const DEFAULT_CHUNK_TTL_MS = 60_000;
export const DEFAULT_MAX_STORED_TRANSFERS = 32;
export const CHUNK_READ_CONCURRENCY = 4;

export interface BreadboardChunkEnvelope {
  readonly __breadboardChunked: true;
  readonly transferId: string;
  readonly chunkIndex: number;
  readonly totalChunks: number;
  readonly data: string;
}

export function isBreadboardChunkEnvelope(value: unknown): value is BreadboardChunkEnvelope {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return (
    record.__breadboardChunked === true &&
    typeof record.transferId === 'string' &&
    record.transferId.length > 0 &&
    typeof record.chunkIndex === 'number' &&
    Number.isInteger(record.chunkIndex) &&
    record.chunkIndex >= 0 &&
    typeof record.totalChunks === 'number' &&
    Number.isInteger(record.totalChunks) &&
    record.totalChunks >= 1 &&
    typeof record.data === 'string'
  );
}

/**
 * Compute the UTF-8 byte length of a JS string without relying on Node `Buffer`
 * or Web `TextEncoder` globals (safe in strict browser VM sandboxes).
 */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
        continue;
      }
      bytes += 3;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Split a string into chunks each bounded by `maxChunkBytes` UTF-8 bytes
 * without splitting UTF-16 surrogate pairs.
 */
export function sliceUtf8SafeChunks(text: string, maxChunkBytes: number): string[] {
  const limit = Math.max(16, Math.trunc(maxChunkBytes));
  if (text.length === 0) return [''];

  const chunks: string[] = [];
  let start = 0;
  let chunkBytes = 0;

  for (let i = 0; i < text.length; ) {
    const code = text.charCodeAt(i);
    let step = 1;
    let charBytes: number;
    if (code < 0x80) {
      charBytes = 1;
    } else if (code < 0x800) {
      charBytes = 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        step = 2;
        charBytes = 4;
      } else {
        charBytes = 3;
      }
    } else {
      charBytes = 3;
    }

    if (chunkBytes > 0 && chunkBytes + charBytes > limit) {
      chunks.push(text.slice(start, i));
      start = i;
      chunkBytes = 0;
    }

    chunkBytes += charBytes;
    i += step;
  }

  if (start < text.length) {
    chunks.push(text.slice(start));
  }

  return chunks;
}

interface StoredChunkTransfer {
  readonly chunks: readonly string[];
  readonly remaining: Set<number>;
  readonly expiresAt: number;
}

export interface ChunkTransferStoreOptions {
  readonly ttlMs?: number;
  readonly maxTransfers?: number;
  readonly now?: () => number;
  readonly createTransferId?: () => string;
}

/**
 * Bounded, TTL-evicting store for in-flight chunked MCP App responses.
 *
 * Chunk `0` is delivered inline in the initial tool result; chunks
 * `1..totalChunks-1` are stored until read or expired. Once every remaining
 * chunk has been read, the transfer entry is removed immediately.
 */
export class ChunkTransferStore {
  private readonly transfers = new Map<string, StoredChunkTransfer>();
  private readonly ttlMs: number;
  private readonly maxTransfers: number;
  private readonly now: () => number;
  private readonly createTransferId: () => string;
  private seq = 0;

  constructor(options: ChunkTransferStoreOptions = {}) {
    this.ttlMs = Math.max(1000, options.ttlMs ?? DEFAULT_CHUNK_TTL_MS);
    this.maxTransfers = Math.max(1, options.maxTransfers ?? DEFAULT_MAX_STORED_TRANSFERS);
    this.now = options.now ?? (() => Date.now());
    this.createTransferId =
      options.createTransferId ??
      (() => {
        this.seq += 1;
        const rand = Math.random().toString(36).slice(2, 10);
        return `bb-${this.seq.toString(36)}-${rand}`;
      });
  }

  private pruneExpired(): void {
    const current = this.now();
    for (const [id, entry] of this.transfers.entries()) {
      if (entry.expiresAt <= current) {
        this.transfers.delete(id);
      }
    }
  }

  create(serializedPayload: string, maxChunkBytes: number): BreadboardChunkEnvelope {
    this.pruneExpired();

    const chunks = sliceUtf8SafeChunks(serializedPayload, maxChunkBytes);
    const transferId = this.createTransferId();
    const totalChunks = chunks.length;

    if (totalChunks > 1) {
      while (this.transfers.size >= this.maxTransfers) {
        const oldestKey = this.transfers.keys().next().value;
        if (oldestKey === undefined) break;
        this.transfers.delete(oldestKey);
      }
      const remaining = new Set<number>();
      for (let i = 1; i < totalChunks; i += 1) remaining.add(i);
      this.transfers.set(transferId, {
        chunks,
        remaining,
        expiresAt: this.now() + this.ttlMs,
      });
    }

    return {
      __breadboardChunked: true,
      transferId,
      chunkIndex: 0,
      totalChunks,
      data: chunks[0] ?? '',
    };
  }

  read(transferId: string, chunkIndex: number): BreadboardChunkEnvelope | null {
    this.pruneExpired();

    const entry = this.transfers.get(transferId);
    if (!entry) return null;
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= entry.chunks.length) {
      return null;
    }

    const data = entry.chunks[chunkIndex]!;
    entry.remaining.delete(chunkIndex);
    if (entry.remaining.size === 0) {
      this.transfers.delete(transferId);
    }

    return {
      __breadboardChunked: true,
      transferId,
      chunkIndex,
      totalChunks: entry.chunks.length,
      data,
    };
  }

  get size(): number {
    this.pruneExpired();
    return this.transfers.size;
  }

  clear(): void {
    this.transfers.clear();
  }
}
