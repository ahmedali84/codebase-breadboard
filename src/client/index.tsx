import React from 'react';
import { BREADBOARD_PACKAGE_NAME, BREADBOARD_TAB_KIND } from '../shared/types.js';
import { BreadboardGlyph } from './BreadboardGlyph.js';
import { BreadboardTab } from './BreadboardTab.js';
import { BreadboardRpcClient } from './rpc.js';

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

export function apply(ctx: any): void {
  const rpc = new BreadboardRpcClient();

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
  ): Promise<{ readonly sent: boolean; readonly error?: string }> => {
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
  function BreadboardBodySlot(props: any) {
    return (
      <BreadboardTab
        rpc={rpc}
        sessionId={props.sessionId}
        useSessions={props.useSessions}
        useTabInfo={props.useTabInfo}
        onSendPrompt={(text) => sendSessionPrompt(props.sessionId, text)}
      />
    );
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
