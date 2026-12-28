import {
  buildUnifiedDiffFromTexts,
  inferPreviewLanguage,
  type CodePreviewDiffData,
  type CodePreviewFileData,
} from '@breadboard/ui/preview';
import { formatDemoRangeLabel, resolveDemoCommitSha } from './demo-rpc.js';
import type { DemoPreviewData, DemoSnapshot } from './snapshot-types.js';

function textByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  return text.length;
}

function getCommitFileText(
  previewData: DemoPreviewData,
  commitSha: string | null,
  filePath: string,
): string | null {
  if (!commitSha) return null;
  const overrides = previewData.commitFiles[commitSha];
  if (overrides && Object.prototype.hasOwnProperty.call(overrides, filePath)) {
    const blobSha = overrides[filePath];
    return blobSha ? previewData.blobs[blobSha] ?? null : null;
  }
  const headBlobSha = previewData.headFiles[filePath];
  return headBlobSha ? previewData.blobs[headBlobSha] ?? null : null;
}

/**
 * Resolve read-only file contents for the static demo's in-UI preview pane.
 * When `preferWorkingTree` is true (e.g., toggled from Working-tree Diff mode),
 * returns the simulated working-tree version if modified or `null` if deleted.
 */
export function resolveDemoFilePreview(
  previewData: DemoPreviewData,
  filePath: string,
  options: { readonly preferWorkingTree?: boolean } = {},
): CodePreviewFileData | null {
  let content: string | null = null;
  if (
    options.preferWorkingTree &&
    Object.prototype.hasOwnProperty.call(previewData.workingTree.files, filePath)
  ) {
    content = previewData.workingTree.files[filePath] ?? null;
  } else {
    const blobSha = previewData.headFiles[filePath];
    content = blobSha ? previewData.blobs[blobSha] ?? null : null;
  }

  if (content === null) return null;

  const lineCount = content.length === 0 ? 0 : content.split(/\r?\n/).length;
  return {
    filePath,
    language: inferPreviewLanguage(filePath),
    content,
    lineCount,
    totalBytes: textByteLength(content),
    truncated: false,
    binary: false,
  };
}

/**
 * Compute a unified `-U3` diff in-browser from `preview-data.json` for any
 * working-tree comparison or commit range in the demo snapshot.
 */
export function resolveDemoDiffPreview(
  previewData: DemoPreviewData,
  snapshot: DemoSnapshot,
  filePath: string,
  base: string,
  target: string | null,
): { readonly diff: CodePreviewDiffData } | { readonly error: string } {
  const baseSha = resolveDemoCommitSha(snapshot, base);
  if (!baseSha) {
    return { error: `Revision "${base}" is outside this demo snapshot.` };
  }

  let targetSha: string | null = null;
  if (target !== null) {
    targetSha = resolveDemoCommitSha(snapshot, target);
    if (!targetSha) {
      return { error: `Revision "${target}" is outside this demo snapshot.` };
    }
  }

  const isWorktree = target === null;
  const isAddedInWorktree = previewData.workingTree.addedPaths.includes(filePath);
  const deletedBaseText = previewData.workingTree.deletedBaseFiles[filePath] ?? null;
  const hasWorktreeOverride = Object.prototype.hasOwnProperty.call(
    previewData.workingTree.files,
    filePath,
  );

  let oldText: string | null;
  if (isWorktree && baseSha === snapshot.headCommit && isAddedInWorktree) {
    oldText = null;
  } else if (isWorktree && deletedBaseText !== null && !getCommitFileText(previewData, baseSha, filePath)) {
    oldText = deletedBaseText;
  } else {
    oldText = getCommitFileText(previewData, baseSha, filePath);
  }

  let newText: string | null;
  if (isWorktree) {
    if (hasWorktreeOverride) {
      newText = previewData.workingTree.files[filePath] ?? null;
    } else {
      newText = getCommitFileText(previewData, snapshot.headCommit, filePath);
    }
  } else {
    newText = getCommitFileText(previewData, targetSha, filePath);
  }

  const computed = buildUnifiedDiffFromTexts(oldText, newText, { contextLines: 3 });

  return {
    diff: {
      filePath,
      language: inferPreviewLanguage(filePath),
      base,
      target,
      rangeLabel: formatDemoRangeLabel(base, target),
      status: computed.status,
      additions: computed.additions,
      deletions: computed.deletions,
      hunks: computed.hunks,
      binary: false,
      truncated: false,
    },
  };
}
