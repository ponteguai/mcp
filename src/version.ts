import { readFileSync } from 'node:fs';

/**
 * The `version` of package.json, reported in the MCP server info. It sits one level above `src/` (tests) and `dist/`
 * (the image copies package.json next to `dist/`).
 */
export function readAppVersion(packageJson: URL | string = new URL('../package.json', import.meta.url)): string {
  try {
    const parsed: unknown = JSON.parse(readFileSync(packageJson, 'utf8'));
    const version = (parsed as { version?: unknown } | null)?.version;
    if (typeof version === 'string' && version !== '') return version;
  } catch {
    // fall through: a missing or unreadable package.json must never stop the server from starting
  }
  return 'unknown';
}

export const APP_VERSION = readAppVersion();
