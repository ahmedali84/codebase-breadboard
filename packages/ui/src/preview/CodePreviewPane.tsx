import React from 'react';
import type { BreadboardDiffStatus } from '@breadboard/core/shared';
import { copyToClipboard } from '../clipboard.js';
import type {
  CodePreviewDiffData,
  CodePreviewDiffHunk,
  CodePreviewExternalLink,
  CodePreviewFileData,
  CodePreviewMode,
} from './types.js';

type TokenKind = 'plain' | 'comment' | 'string' | 'keyword' | 'type' | 'number';

export interface CodeToken {
  readonly kind: TokenKind;
  readonly text: string;
}

const CODE_KEYWORDS: ReadonlySet<string> = new Set([
  'as', 'async', 'await', 'break', 'case', 'catch', 'chan', 'class', 'const', 'continue',
  'crate', 'default', 'def', 'defer', 'del', 'delete', 'do', 'elif', 'else', 'enum', 'except',
  'export', 'extends', 'false', 'finally', 'fn', 'for', 'from', 'func', 'function', 'go',
  'if', 'implements', 'import', 'in', 'instanceof', 'interface', 'is', 'lambda', 'let',
  'loop', 'match', 'mod', 'mut', 'namespace', 'new', 'nil', 'None', 'not', 'null', 'of',
  'or', 'override', 'package', 'pass', 'private', 'protected', 'pub', 'public', 'raise',
  'range', 'readonly', 'ref', 'return', 'select', 'self', 'Self', 'static', 'struct',
  'super', 'switch', 'this', 'throw', 'trait', 'true', 'True', 'False', 'try', 'type',
  'typeof', 'undefined', 'unsafe', 'use', 'var', 'void', 'where', 'while', 'with', 'yield',
]);

const HASH_COMMENT_LANGS: ReadonlySet<string> = new Set([
  'python',
  'shell',
  'yaml',
  'toml',
  'ruby',
]);

const SLASH_COMMENT_LANGS: ReadonlySet<string> = new Set([
  'typescript',
  'javascript',
  'rust',
  'go',
  'java',
  'kotlin',
  'c',
  'cpp',
  'csharp',
  'php',
  'swift',
  'css',
  'json',
]);

function pushToken(out: CodeToken[], kind: TokenKind, text: string): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.kind === kind) {
    out[out.length - 1] = { kind, text: last.text + text };
  } else {
    out.push({ kind, text });
  }
}

function tokenizeLineList(
  lines: readonly string[],
  language: string,
): readonly (readonly CodeToken[])[] {
  if (language === 'text' || language === 'markdown') {
    return lines.map((line) => (line ? [{ kind: 'plain', text: line }] : []));
  }

  const useSlash = SLASH_COMMENT_LANGS.has(language);
  const useHash = HASH_COMMENT_LANGS.has(language);
  const useDash = language === 'sql';
  const result: CodeToken[][] = [];
  let inBlockComment = false;

  for (const line of lines) {
    const tokens: CodeToken[] = [];
    let i = 0;
    const len = line.length;

    while (i < len) {
      if (inBlockComment) {
        const end = line.indexOf('*/', i);
        if (end < 0) {
          pushToken(tokens, 'comment', line.slice(i));
          i = len;
        } else {
          pushToken(tokens, 'comment', line.slice(i, end + 2));
          i = end + 2;
          inBlockComment = false;
        }
        continue;
      }

      const ch = line[i]!;
      const next = line[i + 1];

      if (useSlash && ch === '/' && next === '*') {
        const end = line.indexOf('*/', i + 2);
        if (end < 0) {
          pushToken(tokens, 'comment', line.slice(i));
          inBlockComment = true;
          i = len;
        } else {
          pushToken(tokens, 'comment', line.slice(i, end + 2));
          i = end + 2;
        }
        continue;
      }

      if (
        (useSlash && ch === '/' && next === '/') ||
        (useHash && ch === '#') ||
        (useDash && ch === '-' && next === '-')
      ) {
        pushToken(tokens, 'comment', line.slice(i));
        break;
      }

      if (ch === '"' || ch === "'" || ch === '`') {
        let j = i + 1;
        while (j < len) {
          if (line[j] === '\\') {
            j += 2;
            continue;
          }
          if (line[j] === ch) {
            j += 1;
            break;
          }
          j += 1;
        }
        pushToken(tokens, 'string', line.slice(i, j));
        i = j;
        continue;
      }

      if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]!))) {
        let j = i + 1;
        while (j < len && /[0-9a-fA-FxXoObB._]/.test(line[j]!)) j += 1;
        pushToken(tokens, 'number', line.slice(i, j));
        i = j;
        continue;
      }

      if (/[A-Za-z_$]/.test(ch)) {
        let j = i + 1;
        while (j < len && /[A-Za-z0-9_$]/.test(line[j]!)) j += 1;
        const word = line.slice(i, j);
        if (CODE_KEYWORDS.has(word)) {
          pushToken(tokens, 'keyword', word);
        } else if (word.length >= 2 && /^[A-Z][A-Za-z0-9_]*$/.test(word) && /[a-z]/.test(word)) {
          pushToken(tokens, 'type', word);
        } else {
          pushToken(tokens, 'plain', word);
        }
        i = j;
        continue;
      }

      pushToken(tokens, 'plain', ch);
      i += 1;
    }

    result.push(tokens);
  }

  return result;
}

export function tokenizeSourceLines(
  content: string,
  language: string,
): readonly (readonly CodeToken[])[] {
  const lines = content.length === 0 ? [] : content.split(/\r?\n/);
  return tokenizeLineList(lines, language);
}

/**
 * Tokenize each diff hunk with separate old/new passes so multiline block
 * comments do not bleed across deleted and added versions.
 */
function tokenizeDiffHunks(
  hunks: readonly CodePreviewDiffHunk[],
  language: string,
): readonly (readonly (readonly CodeToken[])[])[] {
  return hunks.map((hunk) => {
    const oldTexts: string[] = [];
    const newTexts: string[] = [];
    const oldIndices: number[] = [];
    const newIndices: number[] = [];

    hunk.lines.forEach((entry, idx) => {
      if (entry.kind === 'delete') {
        oldIndices.push(idx);
        oldTexts.push(entry.text);
      } else if (entry.kind === 'add') {
        newIndices.push(idx);
        newTexts.push(entry.text);
      } else {
        oldIndices.push(idx);
        oldTexts.push(entry.text);
        newIndices.push(idx);
        newTexts.push(entry.text);
      }
    });

    const oldToks = tokenizeLineList(oldTexts, language);
    const newToks = tokenizeLineList(newTexts, language);

    const byLine: (readonly CodeToken[])[] = new Array(hunk.lines.length);
    for (let i = 0; i < oldIndices.length; i += 1) {
      const idx = oldIndices[i]!;
      if (hunk.lines[idx]!.kind === 'delete') {
        byLine[idx] = oldToks[i] ?? [];
      }
    }
    for (let i = 0; i < newIndices.length; i += 1) {
      const idx = newIndices[i]!;
      byLine[idx] = newToks[i] ?? [];
    }
    return byLine;
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function splitDisplayPath(filePath: string): { readonly dir: string; readonly name: string } {
  const slash = filePath.lastIndexOf('/');
  if (slash < 0) return { dir: '', name: filePath };
  return { dir: filePath.slice(0, slash + 1), name: filePath.slice(slash + 1) };
}

function diffStatusLabel(status: BreadboardDiffStatus): string {
  switch (status) {
    case 'added':
      return 'Added';
    case 'modified':
      return 'Modified';
    case 'deleted':
      return 'Deleted';
    case 'renamed':
      return 'Renamed';
    default:
      return 'Unchanged';
  }
}

function renderTokens(tokens: readonly CodeToken[]): React.ReactNode {
  if (tokens.length === 0) return '\n';
  return tokens.map((tok, tIdx) =>
    tok.kind === 'plain' ? (
      <React.Fragment key={tIdx}>{tok.text}</React.Fragment>
    ) : (
      <span key={tIdx} className={`bbp-tok-${tok.kind}`}>
        {tok.text}
      </span>
    ),
  );
}

export interface CodePreviewPaneProps {
  readonly filePath: string;
  readonly line?: number;
  readonly jumpNonce: number;
  readonly mode?: CodePreviewMode;
  readonly diffEnabled?: boolean;
  readonly fileViewDisabledReason?: string | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly data?: CodePreviewFileData | null;
  readonly diffData?: CodePreviewDiffData | null;
  readonly externalLink?: CodePreviewExternalLink | null;
  readonly onChangeMode?: (mode: CodePreviewMode) => void;
  readonly onSelectLine: (line: number) => void;
  readonly onRetry: () => void;
  readonly onClose: () => void;
}

export function CodePreviewPane({
  filePath,
  line,
  jumpNonce,
  mode = 'file',
  diffEnabled = false,
  fileViewDisabledReason = null,
  loading,
  error,
  data = null,
  diffData = null,
  externalLink = null,
  onChangeMode,
  onSelectLine,
  onRetry,
  onClose,
}: CodePreviewPaneProps) {
  const [copiedPath, setCopiedPath] = React.useState(false);
  const paneRef = React.useRef<HTMLElement | null>(null);
  const bodyRef = React.useRef<HTMLDivElement | null>(null);
  const activeLineRef = React.useRef<HTMLDivElement | null>(null);
  const firstChangedRef = React.useRef<HTMLDivElement | null>(null);

  const isDiffMode = mode === 'diff';
  const activeLanguage = isDiffMode
    ? diffData?.language ?? data?.language ?? 'text'
    : data?.language ?? diffData?.language ?? 'text';
  const isTruncated = isDiffMode ? Boolean(diffData?.truncated) : Boolean(data?.truncated);
  const totalBytes = isDiffMode ? diffData?.totalBytes : data?.totalBytes;

  const tokenizedFileLines = React.useMemo(
    () => (!isDiffMode && data && !data.binary ? tokenizeSourceLines(data.content, data.language) : []),
    [isDiffMode, data],
  );

  const tokenizedDiffHunks = React.useMemo(
    () =>
      isDiffMode && diffData && !diffData.binary
        ? tokenizeDiffHunks(diffData.hunks, diffData.language)
        : [],
    [isDiffMode, diffData],
  );

  const diffTargetMatch = React.useMemo(() => {
    if (!isDiffMode || !diffData || !line || diffData.hunks.length === 0) {
      return { found: false, hunkIdx: -1, lineIdx: -1 };
    }
    const matchOld = diffData.status === 'deleted';
    for (let h = 0; h < diffData.hunks.length; h += 1) {
      const hunk = diffData.hunks[h]!;
      for (let i = 0; i < hunk.lines.length; i += 1) {
        const entry = hunk.lines[i]!;
        const candidate = matchOld ? entry.oldLine : entry.newLine;
        if (candidate === line) {
          return { found: true, hunkIdx: h, lineIdx: i };
        }
      }
    }
    return { found: false, hunkIdx: -1, lineIdx: -1 };
  }, [isDiffMode, diffData, line]);

  const firstChangedCoords = React.useMemo(() => {
    if (!isDiffMode || !diffData) return null;
    for (let h = 0; h < diffData.hunks.length; h += 1) {
      const hunk = diffData.hunks[h]!;
      for (let i = 0; i < hunk.lines.length; i += 1) {
        const kind = hunk.lines[i]!.kind;
        if (kind === 'add' || kind === 'delete') {
          return { hunkIdx: h, lineIdx: i };
        }
      }
    }
    return null;
  }, [isDiffMode, diffData]);

  const targetLineOutsideDiff =
    isDiffMode &&
    Boolean(line) &&
    Boolean(diffData) &&
    !diffData!.binary &&
    diffData!.hunks.length > 0 &&
    !diffTargetMatch.found;

  React.useEffect(() => {
    if (!copiedPath) return;
    const timer = window.setTimeout(() => setCopiedPath(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copiedPath]);

  // Center the requested symbol line (or first changed line in diff mode) when target/data updates
  React.useEffect(() => {
    if (isDiffMode) {
      if (!diffData || diffData.binary) return;
      const targetRow = diffTargetMatch.found ? activeLineRef.current : firstChangedRef.current;
      if (targetRow && typeof targetRow.scrollIntoView === 'function') {
        targetRow.scrollIntoView({ block: 'center', behavior: 'auto' });
      } else if (bodyRef.current) {
        bodyRef.current.scrollTop = 0;
      }
      return;
    }

    if (!data || data.binary) return;
    if (line) {
      const row = activeLineRef.current;
      if (row && typeof row.scrollIntoView === 'function') {
        row.scrollIntoView({ block: 'center', behavior: 'auto' });
      }
    } else if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [filePath, line, jumpNonce, isDiffMode, data, diffData, diffTargetMatch.found]);

  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    },
    [onClose],
  );

  const handleCopyPath = React.useCallback(async () => {
    const text = line ? `${filePath}:${line}` : filePath;
    const ok = await copyToClipboard(text);
    if (ok) setCopiedPath(true);
  }, [filePath, line]);

  const handleRecenterLine = React.useCallback(() => {
    if (targetLineOutsideDiff && !fileViewDisabledReason && onChangeMode) {
      onChangeMode('file');
      return;
    }
    const row = activeLineRef.current;
    if (row && typeof row.scrollIntoView === 'function') {
      row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [targetLineOutsideDiff, fileViewDisabledReason, onChangeMode]);

  const { dir, name } = splitDisplayPath(filePath);
  const activePayload = isDiffMode ? diffData : data;

  return (
    <aside
      className="bbp-preview-pane"
      ref={paneRef}
      tabIndex={-1}
      aria-label={`${isDiffMode ? 'Diff' : 'Code'} preview: ${filePath}`}
      onKeyDown={handleKeyDown}
    >
      <div className="bbp-preview-head">
        <div className="bbp-preview-title" title={filePath}>
          {dir ? <span className="bbp-preview-dir">{dir}</span> : null}
          <span className="bbp-preview-name">{name}</span>
          {line ? (
            <button
              type="button"
              className="bbp-preview-line-chip"
              title={
                targetLineOutsideDiff && !fileViewDisabledReason
                  ? `Line ${line} is outside diff context — click to view in File`
                  : `Jump to line ${line}`
              }
              onClick={handleRecenterLine}
            >
              L{line}
            </button>
          ) : null}
          {activeLanguage && activeLanguage !== 'text' ? (
            <span className="bbp-tag">{activeLanguage}</span>
          ) : null}
          {isTruncated ? (
            <span
              className="bbp-tag bbp-tag-warn"
              title={
                totalBytes !== undefined
                  ? `Showing first 512 KiB of ${formatBytes(totalBytes)}`
                  : 'Preview truncated at 512 KiB'
              }
            >
              Truncated
            </span>
          ) : null}
        </div>

        <div className="bbp-preview-actions">
          {diffEnabled && onChangeMode ? (
            <div className="bbp-mode-switch" role="tablist" aria-label="Preview mode">
              <button
                type="button"
                role="tab"
                aria-selected={isDiffMode}
                className={`bbp-mode-btn${isDiffMode ? ' bbp-mode-btn-active' : ''}`}
                onClick={() => onChangeMode('diff')}
              >
                Diff
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={!isDiffMode}
                disabled={Boolean(fileViewDisabledReason)}
                title={fileViewDisabledReason ?? 'Show full file'}
                className={`bbp-mode-btn${!isDiffMode ? ' bbp-mode-btn-active' : ''}`}
                onClick={() => onChangeMode('file')}
              >
                File
              </button>
            </div>
          ) : null}

          {externalLink ? (
            <a
              className="bbp-preview-btn bbp-preview-link"
              href={externalLink.href}
              target="_blank"
              rel="noopener noreferrer"
              title={externalLink.title ?? `Open in ${externalLink.label}`}
            >
              {externalLink.label} ↗
            </a>
          ) : null}

          <button
            type="button"
            className="bbp-preview-btn"
            title={line ? `Copy ${filePath}:${line}` : `Copy ${filePath}`}
            onClick={() => void handleCopyPath()}
          >
            {copiedPath ? 'Copied' : 'Copy path'}
          </button>
          <button
            type="button"
            className="bbp-preview-close"
            title="Close preview (Esc)"
            aria-label="Close code preview"
            onClick={onClose}
          >
            ×
          </button>
        </div>
      </div>

      {isDiffMode && diffData ? (
        <div className="bbp-diff-bar">
          <div className="bbp-diff-meta">
            <span className={`bbp-diff-status bbp-diff-status-${diffData.status}`}>
              {diffStatusLabel(diffData.status)}
            </span>
            <span className="bbp-diff-range" title={diffData.rangeLabel}>
              {diffData.rangeLabel}
            </span>
            {diffData.additions > 0 || diffData.deletions > 0 ? (
              <span className="bbp-diff-counts" aria-label={`${diffData.additions} additions, ${diffData.deletions} deletions`}>
                <span className="bbp-diff-stat-add">+{diffData.additions}</span>
                <span className="bbp-diff-stat-del">−{diffData.deletions}</span>
              </span>
            ) : null}
          </div>

          {targetLineOutsideDiff && !fileViewDisabledReason && onChangeMode ? (
            <button
              type="button"
              className="bbp-diff-jump-file"
              onClick={() => onChangeMode('file')}
            >
              L{line} outside diff · View File →
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="bbp-preview-body" ref={bodyRef}>
        {loading && !activePayload ? (
          <div className="bbp-preview-empty">
            Loading {isDiffMode ? `diff for ${name}` : name}…
          </div>
        ) : error ? (
          <div className="bbp-preview-empty" role="alert">
            <div>{error}</div>
            <button type="button" className="bbp-preview-btn" onClick={onRetry}>
              Retry
            </button>
          </div>
        ) : isDiffMode ? (
          !diffData ? (
            <div className="bbp-preview-empty">No diff loaded.</div>
          ) : diffData.binary ? (
            <div className="bbp-preview-empty">
              <div>
                Binary file diff
                {diffData.totalBytes !== undefined ? ` (${formatBytes(diffData.totalBytes)})` : ''}{' '}
                cannot be previewed as text.
              </div>
            </div>
          ) : diffData.hunks.length === 0 ? (
            <div className="bbp-preview-empty">
              <div>No text changes in {diffData.rangeLabel}.</div>
              {!fileViewDisabledReason && onChangeMode ? (
                <button
                  type="button"
                  className="bbp-preview-btn"
                  onClick={() => onChangeMode('file')}
                >
                  View full file
                </button>
              ) : null}
            </div>
          ) : (
            <div className="bbp-code-lines bbp-diff-lines" role="region" aria-label="Unified file diff">
              {diffData.hunks.map((hunk, hIdx) => {
                const hunkToks = tokenizedDiffHunks[hIdx] ?? [];
                return (
                  <React.Fragment key={`${hIdx}:${hunk.header}`}>
                    <div className="bbp-diff-hunk-head">{hunk.header}</div>
                    {hunk.lines.map((entry, lIdx) => {
                      const isTarget =
                        diffTargetMatch.found &&
                        diffTargetMatch.hunkIdx === hIdx &&
                        diffTargetMatch.lineIdx === lIdx;
                      const isFirstChanged =
                        firstChangedCoords !== null &&
                        firstChangedCoords.hunkIdx === hIdx &&
                        firstChangedCoords.lineIdx === lIdx;
                      const clickableLine =
                        diffData.status === 'deleted'
                          ? entry.oldLine
                          : entry.newLine ?? entry.oldLine;
                      const sign =
                        entry.kind === 'add' ? '+' : entry.kind === 'delete' ? '−' : ' ';
                      const tokens = hunkToks[lIdx] ?? [];

                      return (
                        <div
                          key={`${hIdx}:${lIdx}`}
                          ref={
                            isTarget
                              ? activeLineRef
                              : isFirstChanged
                                ? firstChangedRef
                                : undefined
                          }
                          className={`bbp-code-line bbp-diff-line-${entry.kind}${isTarget ? ' bbp-code-line-active' : ''}`}
                          data-old-line={entry.oldLine ?? undefined}
                          data-new-line={entry.newLine ?? undefined}
                        >
                          <button
                            type="button"
                            className="bbp-diff-gutter bbp-diff-gutter-old"
                            tabIndex={-1}
                            disabled={clickableLine === null}
                            title={
                              entry.oldLine !== null ? `Old line ${entry.oldLine}` : undefined
                            }
                            onClick={() => {
                              if (clickableLine !== null) onSelectLine(clickableLine);
                            }}
                          >
                            {entry.oldLine ?? ''}
                          </button>
                          <button
                            type="button"
                            className="bbp-diff-gutter bbp-diff-gutter-new"
                            tabIndex={-1}
                            disabled={clickableLine === null}
                            title={
                              entry.newLine !== null ? `New line ${entry.newLine}` : undefined
                            }
                            onClick={() => {
                              if (clickableLine !== null) onSelectLine(clickableLine);
                            }}
                          >
                            {entry.newLine ?? ''}
                          </button>
                          <span className={`bbp-diff-sign bbp-diff-sign-${entry.kind}`} aria-hidden="true">
                            {sign}
                          </span>
                          <span className="bbp-code-text">{renderTokens(tokens)}</span>
                        </div>
                      );
                    })}
                  </React.Fragment>
                );
              })}
              {diffData.truncated ? (
                <div className="bbp-preview-truncated-note">
                  Diff preview truncated at 512 KiB
                  {diffData.totalBytes !== undefined
                    ? ` (full diff: ${formatBytes(diffData.totalBytes)})`
                    : ''}
                  .
                </div>
              ) : null}
            </div>
          )
        ) : data?.binary ? (
          <div className="bbp-preview-empty">
            <div>Binary file ({formatBytes(data.totalBytes)}) cannot be previewed as text.</div>
          </div>
        ) : tokenizedFileLines.length === 0 ? (
          <div className="bbp-preview-empty">Empty file.</div>
        ) : (
          <div className="bbp-code-lines" role="region" aria-label="File contents">
            {tokenizedFileLines.map((tokens, idx) => {
              const lineNum = idx + 1;
              const isTarget = line === lineNum;
              return (
                <div
                  key={lineNum}
                  ref={isTarget ? activeLineRef : undefined}
                  className={`bbp-code-line${isTarget ? ' bbp-code-line-active' : ''}`}
                  data-line={lineNum}
                >
                  <button
                    type="button"
                    className="bbp-code-gutter"
                    tabIndex={-1}
                    title={`Highlight line ${lineNum}`}
                    onClick={() => onSelectLine(lineNum)}
                  >
                    {lineNum}
                  </button>
                  <span className="bbp-code-text">{renderTokens(tokens)}</span>
                </div>
              );
            })}
            {data?.truncated ? (
              <div className="bbp-preview-truncated-note">
                Preview truncated at 512 KiB (total file size: {formatBytes(data.totalBytes)}).
              </div>
            ) : null}
          </div>
        )}
      </div>
    </aside>
  );
}
