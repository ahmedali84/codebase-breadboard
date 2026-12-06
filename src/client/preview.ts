/**
 * The `dsh-resource://file/session/<sessionId>/<path>` address used by DSH's
 * document preview. Kept local (rather than importing DSH's internal utility)
 * so the plugin stays dependency-free; the grammar is documented in
 * `@deepseek-ai/dsh-util-workspace-path`.
 */
const FILE_ADDRESS_PREFIX = 'dsh-resource://file/';

/** Component-encode one id or path segment, keeping `:` literal for drive letters. */
function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/%3A/gi, ':');
}

function encodePath(path: string): string {
  return path.split('/').map(encodeSegment).join('/');
}

/**
 * Build the preview address for one workspace-relative file.
 *
 * Backslashes are normalized and leading `./` prefixes are dropped, matching
 * the Host's accepted workspace path spellings.
 */
export function sessionFileAddress(sessionId: string, path: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  return `${FILE_ADDRESS_PREFIX}session/${encodeSegment(sessionId)}/${encodePath(normalized)}`;
}

/**
 * Convert Breadboard's `sourceLocation` (`L68`) to the 1-based line expected by
 * DSH's file preview navigation. Unknown or malformed locations return
 * `undefined`, leaving the preview at its existing position.
 */
export function previewLine(sourceLocation: string | null | undefined): number | undefined {
  if (!sourceLocation) return undefined;
  const match = /^L(\d+)(?:\b|$)/.exec(sourceLocation.trim());
  if (!match) return undefined;
  const line = Number(match[1]);
  return Number.isInteger(line) && line >= 1 ? line : undefined;
}
