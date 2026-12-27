/**
 * Pure POSIX path & deterministic name-ordering helpers shared between
 * projection (Node) and browser-side diff overlays (`@breadboard/core/shared`).
 */

export function normalizePosixPath(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/^\/+/, '');
}

export function splitPathForBreadboard(filePath: string): {
  railId: string;
  sectionId: string;
  fileName: string;
} {
  const parts = filePath.split('/').filter(Boolean);
  if (parts.length <= 1) {
    return {
      railId: '(root)',
      sectionId: '(root)',
      fileName: parts[0] ?? filePath,
    };
  }
  const railId = parts[0]!;
  const fileName = parts[parts.length - 1]!;
  const middle = parts.slice(1, -1);
  const sectionId = middle.length === 0 ? '(root)' : middle.join('/');
  return { railId, sectionId, fileName };
}

export function compareStableNames(a: string, b: string): number {
  if (a === '(root)' && b !== '(root)') return -1;
  if (b === '(root)' && a !== '(root)') return 1;
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}
