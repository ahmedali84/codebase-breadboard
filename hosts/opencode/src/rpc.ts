import { Rpc } from '@opencode/plugin/rpc';

export const BREADBOARD_OPENCODE_PLUGIN_ID = 'breadboard';

export interface BreadboardAppHtmlOutput {
  readonly html: string;
}

export interface BreadboardRpcDispatchInput {
  readonly endpoint: string;
  readonly payload?: Readonly<Record<string, unknown>>;
}

export interface BreadboardRpcDispatchOutput {
  readonly data: unknown;
}

export interface BreadboardRpcServiceErrorData {
  readonly code: string;
  readonly status: number;
}

/**
 * Shared OpenCode plugin RPC contract between `hosts/opencode/src/server.ts`
 * and the Rune Psychoscript GUI plugin (`hosts/opencode/gui/`). Uses portable
 * JSON Schema definitions so neither side needs extra schema runtime libraries.
 */
export const BreadboardOpenCodeRpc = Rpc.define({
  id: BREADBOARD_OPENCODE_PLUGIN_ID,
  methods: {
    appHtml: {
      input: {
        type: 'object',
        properties: {},
      },
      output: {
        type: 'object',
        properties: {
          html: { type: 'string' },
        },
        required: ['html'],
      },
    },
    dispatch: {
      input: {
        type: 'object',
        properties: {
          endpoint: { type: 'string' },
          payload: {
            type: 'object',
            additionalProperties: true,
          },
        },
        required: ['endpoint'],
      },
      output: {
        type: 'object',
        properties: {
          data: {},
        },
        required: ['data'],
      },
      errors: {
        service_error: {
          type: 'object',
          properties: {
            code: { type: 'string' },
            status: { type: 'number' },
          },
          required: ['code', 'status'],
        },
      },
    },
  },
  events: {},
});
