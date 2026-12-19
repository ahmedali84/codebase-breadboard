import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { BREADBOARD_EMBED_HOST_READY_KEY } from './bridge-protocol.js';

export interface OpencodeEmbedWindowLike {
  readonly opencode?: {
    readonly postMessage?: (payload: unknown) => void;
  };
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
  dispatchEvent?(event: Event): boolean;
  setInterval?(fn: () => void, ms: number): ReturnType<typeof setInterval>;
  clearInterval?(id: ReturnType<typeof setInterval>): void;
}

function isJsonRpcPayload(value: unknown): value is JSONRPCMessage {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    (value as { readonly jsonrpc?: unknown }).jsonrpc === '2.0'
  );
}

function isHostReadySignal(value: unknown): boolean {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    (value as Record<string, unknown>)[BREADBOARD_EMBED_HOST_READY_KEY] === true
  );
}

/**
 * MCP SDK `Transport` adapter for OpenCode Desktop Rune's `ui.embed` surface.
 *
 * Inside Rune `ui.embed`, Breadboard runs as the top-level document of an
 * isolated CEF tab (`window.parent === window`) rather than inside an `<iframe>`.
 * Host → page frames arrive via `CustomEvent('opencode:message', { detail })`,
 * and page → host frames leave via `window.opencode.postMessage(payload)`.
 *
 * Because Rune injects `window.opencode` right after `document.write()` finishes
 * (immediately before draining queued `Embeds.PostMessage` events), outbound
 * messages sent during early bootstrap are queued until either
 * `window.opencode.postMessage` appears or `{ __breadboardHostReady: true }`
 * arrives from the Psychoscript host.
 */
export class OpencodeEmbedTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;

  private readonly target: OpencodeEmbedWindowLike;
  private readonly outboundQueue: JSONRPCMessage[] = [];
  private started = false;
  private closed = false;
  private bridgeReady = false;
  private readyPollTimer: ReturnType<typeof setInterval> | null = null;

  constructor(target: OpencodeEmbedWindowLike = window as unknown as OpencodeEmbedWindowLike) {
    this.target = target;
  }

  private hasNativePostMessage(): boolean {
    return typeof this.target.opencode?.postMessage === 'function';
  }

  private deliverRaw(message: JSONRPCMessage): void {
    const post = this.target.opencode?.postMessage;
    if (typeof post === 'function') {
      post(message);
      return;
    }
    if (typeof this.target.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      this.target.dispatchEvent(new CustomEvent('opencode:send', { detail: message }));
      return;
    }
    throw new Error('OpenCode embed message bridge is unavailable.');
  }

  private canDeliver(): boolean {
    return (
      this.hasNativePostMessage() ||
      (this.bridgeReady && typeof this.target.dispatchEvent === 'function')
    );
  }

  private flushOutbound(): void {
    if (this.closed || !this.bridgeReady || !this.canDeliver()) return;
    while (this.outboundQueue.length > 0) {
      const next = this.outboundQueue.shift()!;
      try {
        this.deliverRaw(next);
      } catch (err) {
        this.onerror?.(err instanceof Error ? err : new Error(String(err)));
        break;
      }
    }
  }

  private markReady(): void {
    if (this.closed) return;
    this.bridgeReady = true;
    this.stopReadyPoll();
    this.flushOutbound();
  }

  private stopReadyPoll(): void {
    if (this.readyPollTimer !== null) {
      const clear = this.target.clearInterval?.bind(this.target) ?? clearInterval;
      clear(this.readyPollTimer);
      this.readyPollTimer = null;
    }
  }

  private readonly handleMessage = (event: Event): void => {
    if (this.closed) return;
    const detail = (event as CustomEvent<unknown>).detail;
    if (isHostReadySignal(detail)) {
      this.markReady();
      return;
    }
    // Any inbound message from the Rune host proves `sync_ready_embed` has already
    // installed `window.opencode.postMessage`.
    if (!this.bridgeReady && this.hasNativePostMessage()) {
      this.markReady();
    }
    if (isJsonRpcPayload(detail)) {
      this.onmessage?.(detail);
    }
  };

  async start(): Promise<void> {
    if (this.started || this.closed) return;
    this.started = true;
    this.target.addEventListener('opencode:message', this.handleMessage);

    if (this.hasNativePostMessage()) {
      this.markReady();
      return;
    }

    const schedule = this.target.setInterval?.bind(this.target) ?? setInterval;
    this.readyPollTimer = schedule(() => {
      if (this.closed) {
        this.stopReadyPoll();
        return;
      }
      if (this.hasNativePostMessage()) {
        this.markReady();
      }
    }, 25);
  }

  async send(message: JSONRPCMessage): Promise<void> {
    if (this.closed) {
      throw new Error('OpencodeEmbedTransport is closed.');
    }
    if (!this.bridgeReady && this.hasNativePostMessage()) {
      this.markReady();
    }
    if (this.bridgeReady && this.canDeliver() && this.outboundQueue.length === 0) {
      this.deliverRaw(message);
      return;
    }
    this.outboundQueue.push(message);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.outboundQueue.length = 0;
    this.stopReadyPoll();
    if (this.started) {
      this.target.removeEventListener('opencode:message', this.handleMessage);
    }
    this.onclose?.();
  }
}
