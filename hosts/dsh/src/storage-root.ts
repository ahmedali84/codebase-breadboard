import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Isolated Breadboard data root for the DeepSeek Harness (DSH) plugin.
 * Kept strictly independent from other harnesses (Antigravity, OpenCode, etc.).
 */
export function getDshPluginDataRoot(): string {
  const profileDir = process.env.DSH_PROFILE_DIR?.trim();
  if (profileDir) {
    return join(profileDir, 'data', 'breadboard');
  }
  const dshHome = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh');
  return join(dshHome, 'data', 'breadboard');
}
