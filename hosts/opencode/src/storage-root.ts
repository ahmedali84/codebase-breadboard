import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Resolve the isolated on-disk storage directory for the OpenCode Breadboard
 * host. Never shares CBM SQLite caches, `ui-state.json`, or `communities.json`
 * with DSH or other harnesses unless the user explicitly points them at the
 * same path.
 *
 * Resolution order:
 * 1. `BREADBOARD_OPENCODE_DATA_DIR` environment variable
 * 2. `options.dataDir` from `opencode.json` plugin options
 * 3. `${XDG_DATA_HOME:-~/.local/share}/opencode/breadboard`
 */
export function resolveOpencodeDataRoot(
  options?: Readonly<Record<string, unknown>>,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const fromEnv = env.BREADBOARD_OPENCODE_DATA_DIR?.trim();
  if (fromEnv) return resolve(fromEnv);

  const fromOptions = typeof options?.dataDir === 'string' ? options.dataDir.trim() : '';
  if (fromOptions) return resolve(fromOptions);

  const xdgDataHome = env.XDG_DATA_HOME?.trim() || join(homedir(), '.local', 'share');
  return resolve(join(xdgDataHome, 'opencode', 'breadboard'));
}
