import React from 'react';
import {
  BreadboardApp,
  BreadboardGlyph,
  type BreadboardHost,
  type BreadboardPromptResult,
} from '@breadboard/ui';
import { BREADBOARD_PACKAGE_NAME, BREADBOARD_TAB_KIND } from './constants.js';
import { sessionFileAddress } from './preview.js';
import { DshBreadboardRpcClient } from './rpc.js';

export const inject = ['slots', 'sidebarRightTabs', 'sidebarRight'];

function BreadboardGuideIcon(props: { readonly size?: number }) {
  return <BreadboardGlyph size={props?.size ?? 20} />;
}

function BreadboardTabTitle() {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <BreadboardGlyph size={14} />
      <span>Breadboard</span>
    </span>
  );
}

interface DshTabSlotProps {
  readonly sessionId: string;
  readonly useSessions: <T>(selector: (state: any) => T) => T;
  readonly useTabInfo: () => {
    readonly tab: {
      readonly visible: boolean;
      readonly actions: {
        readonly bindCommands: (commands: { readonly refresh?: () => void }) => () => void;
        readonly openResource: (
          address: string,
          options?: { readonly params?: { readonly line?: number } },
        ) => void;
      };
    };
  };
}

export function apply(ctx: any): void {
  const rpc = new DshBreadboardRpcClient();

  // 1. Register Breadboard as a right-sidebar page tab type (with guide entry)
  ctx.effect(() =>
    ctx.sidebarRightTabs.register({
      id: BREADBOARD_PACKAGE_NAME,
      kind: BREADBOARD_TAB_KIND,
      priority: 'extension',
      keepMounted: true,
      title: () => 'Breadboard',
      guide: [
        {
          id: 'breadboard',
          order: 45,
          title: () => 'Breadboard',
          description: () => 'Vertical codebase dependency map powered by CBM',
          icon: BreadboardGuideIcon,
        },
      ],
    }),
  );

  const sendSessionPrompt = async (
    sessionId: string,
    text: string,
  ): Promise<BreadboardPromptResult> => {
    try {
      const sessions = ctx.get?.('sessions') ?? ctx.sessions;
      const binding = sessions?.binding?.(sessionId);
      const session = binding?.session;
      if (!session || typeof session.prompt !== 'function') {
        return { sent: false, error: 'Active DSH session is not available for direct prompts.' };
      }
      const result = await session.prompt([{ type: 'text', text }], 'queue');
      if (result && result.ok === false) {
        const message =
          typeof result.error?.message === 'string' && result.error.message.trim()
            ? result.error.message.trim()
            : 'Session rejected the prompt.';
        return { sent: false, error: message };
      }
      return { sent: true };
    } catch (err) {
      return {
        sent: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  };

  // 2. Register tab body into sidebar.right.pane.tab
  function BreadboardBodySlot(props: DshTabSlotProps) {
    const { tab } = props.useTabInfo();
    const cwd = props.useSessions(
      (sessions: any) => sessions?.byId?.[props.sessionId]?.cwd as string | undefined,
    );
    const sessionRunning = props.useSessions((sessions: any) =>
      Boolean(sessions?.byId?.[props.sessionId]?.running),
    );
    const openResource = tab.actions.openResource;
    const bindCommands = tab.actions.bindCommands;

    const host = React.useMemo<BreadboardHost>(
      () => ({
        rpc,
        workspacePath: cwd,
        visible: tab.visible,
        sessionRunning,
        themeClassName: 'bb-theme-dsh',
        bindCommands,
        sendPrompt: (text) => sendSessionPrompt(props.sessionId, text),
        openFile:
          typeof openResource === 'function' && Boolean(props.sessionId)
            ? (filePath, options) => {
                const address = sessionFileAddress(props.sessionId, filePath);
                if (options?.line !== undefined) {
                  openResource(address, { params: { line: options.line } });
                } else {
                  openResource(address);
                }
                return { opened: true };
              }
            : undefined,
      }),
      [cwd, tab.visible, sessionRunning, bindCommands, openResource, props.sessionId],
    );

    return <BreadboardApp host={host} />;
  }

  ctx.effect(() =>
    ctx.slots.inject('sidebar.right.pane.tab', () =>
      ctx.slots.register(
        {
          name: 'sidebar.right.pane.tab',
          key: BREADBOARD_PACKAGE_NAME,
        },
        BreadboardBodySlot,
      ),
    ),
  );

  // 3. Register tab chip title
  ctx.effect(() =>
    ctx.slots.inject('sidebar.right.pane.tab.title', () =>
      ctx.slots.register(
        {
          name: 'sidebar.right.pane.tab.title',
          key: BREADBOARD_PACKAGE_NAME,
        },
        BreadboardTabTitle,
      ),
    ),
  );

  // 4. Open/focus right-sidebar tab automatically when the user runs /breadboard in chat
  ctx.effect(() =>
    ctx.on('command/executed', (_sessionId: string, commandName: string, result: any) => {
      if (commandName !== 'breadboard') return;
      if (result && result.kind === 'error') return;
      try {
        ctx.sidebarRight.openTab(BREADBOARD_TAB_KIND);
      } catch {
        // Ignore if no active session surface is mounted
      }
    }),
  );
}
