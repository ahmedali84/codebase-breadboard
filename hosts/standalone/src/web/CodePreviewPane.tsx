import React from 'react';
import { copyToClipboard } from '@breadboard/ui';
import type { FilePreviewResponse } from '../shared-types.js';

type TokenKind = 'plain' | 'comment' | 'string' | 'keyword' | 'type' | 'number';

interface CodeToken {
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

export function tokenizeSourceLines(
  content: string,
  language: string,
): readonly (readonly CodeToken[])[] {
  const lines = content.length === 0 ? [] : content.split(/\r?\n/);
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

      // Block comment start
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

      // Single-line comments
      if (
        (useSlash && ch === '/' && next === '/') ||
        (useHash && ch === '#') ||
        (useDash && ch === '-' && next === '-')
      ) {
        pushToken(tokens, 'comment', line.slice(i));
        break;
      }

      // Quoted strings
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

      // Numbers
      if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]!))) {
        let j = i + 1;
        while (j < len && /[0-9a-fA-FxXoObB._]/.test(line[j]!)) j += 1;
        pushToken(tokens, 'number', line.slice(i, j));
        i = j;
        continue;
      }

      // Identifiers / keywords / PascalCase types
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

export interface CodePreviewPaneProps {
  readonly filePath: string;
  readonly line?: number;
  readonly jumpNonce: number;
  readonly loading: boolean;
  readonly error: string | null;
  readonly data: FilePreviewResponse | null;
  readonly onSelectLine: (line: number) => void;
  readonly onRetry: () => void;
  readonly onClose: () => void;
}

export function CodePreviewPane({
  filePath,
  line,
  jumpNonce,
  loading,
  error,
  data,
  onSelectLine,
  onRetry,
  onClose,
}: CodePreviewPaneProps) {
  const [copiedPath, setCopiedPath] = React.useState(false);
  const paneRef = React.useRef<HTMLElement | null>(null);
  const activeLineRef = React.useRef<HTMLDivElement | null>(null);

  const tokenizedLines = React.useMemo(
    () => (data && !data.binary ? tokenizeSourceLines(data.content, data.language) : []),
    [data],
  );

  React.useEffect(() => {
    if (!copiedPath) return;
    const timer = window.setTimeout(() => setCopiedPath(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copiedPath]);

  // Center the requested symbol line whenever `filePath`, `line`, `jumpNonce`, or loaded data updates
  React.useEffect(() => {
    if (!line || !data || data.binary) return;
    const row = activeLineRef.current;
    if (row && typeof row.scrollIntoView === 'function') {
      row.scrollIntoView({ block: 'center', behavior: 'auto' });
    }
  }, [filePath, line, jumpNonce, data]);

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
    const row = activeLineRef.current;
    if (row && typeof row.scrollIntoView === 'function') {
      row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, []);

  const { dir, name } = splitDisplayPath(filePath);

  return (
    <aside
      className="bbs-preview-pane"
      ref={paneRef}
      tabIndex={-1}
      aria-label={`Code preview: ${filePath}`}
      onKeyDown={handleKeyDown}
    >
      <div className="bbs-preview-head">
        <div className="bbs-preview-title" title={filePath}>
          {dir ? <span className="bbs-preview-dir">{dir}</span> : null}
          <span className="bbs-preview-name">{name}</span>
          {line ? (
            <button
              type="button"
              className="bbs-preview-line-chip"
              title={`Jump to line ${line}`}
              onClick={handleRecenterLine}
            >
              L{line}
            </button>
          ) : null}
          {data?.language && data.language !== 'text' ? (
            <span className="bbs-tag">{data.language}</span>
          ) : null}
          {data?.truncated ? (
            <span
              className="bbs-tag bbs-tag-warn"
              title={`Showing first 512 KiB of ${formatBytes(data.totalBytes)}`}
            >
              Truncated
            </span>
          ) : null}
        </div>

        <div className="bbs-preview-actions">
          <button
            type="button"
            className="bbs-preview-btn"
            title={line ? `Copy ${filePath}:${line}` : `Copy ${filePath}`}
            onClick={() => void handleCopyPath()}
          >
            {copiedPath ? 'Copied' : 'Copy path'}
          </button>
          <button
            type="button"
            className="bbs-preview-close"
            title="Close preview (Esc)"
            aria-label="Close code preview"
            onClick={onClose}
          >
            ×
          </button>
        </div>
      </div>

      <div className="bbs-preview-body">
        {loading && !data ? (
          <div className="bbs-preview-empty">Loading {name}…</div>
        ) : error ? (
          <div className="bbs-preview-empty" role="alert">
            <div>{error}</div>
            <button type="button" className="bbs-preview-btn" onClick={onRetry}>
              Retry
            </button>
          </div>
        ) : data?.binary ? (
          <div className="bbs-preview-empty">
            <div>Binary file ({formatBytes(data.totalBytes)}) cannot be previewed as text.</div>
          </div>
        ) : tokenizedLines.length === 0 ? (
          <div className="bbs-preview-empty">Empty file.</div>
        ) : (
          <div className="bbs-code-lines" role="region" aria-label="File contents">
            {tokenizedLines.map((tokens, idx) => {
              const lineNum = idx + 1;
              const isTarget = line === lineNum;
              return (
                <div
                  key={lineNum}
                  ref={isTarget ? activeLineRef : undefined}
                  className={`bbs-code-line${isTarget ? ' bbs-code-line-active' : ''}`}
                  data-line={lineNum}
                >
                  <button
                    type="button"
                    className="bbs-code-gutter"
                    tabIndex={-1}
                    title={`Highlight line ${lineNum}`}
                    onClick={() => onSelectLine(lineNum)}
                  >
                    {lineNum}
                  </button>
                  <span className="bbs-code-text">
                    {tokens.length === 0
                      ? '\n'
                      : tokens.map((tok, tIdx) =>
                          tok.kind === 'plain' ? (
                            <React.Fragment key={tIdx}>{tok.text}</React.Fragment>
                          ) : (
                            <span key={tIdx} className={`bbs-tok-${tok.kind}`}>
                              {tok.text}
                            </span>
                          ),
                        )}
                  </span>
                </div>
              );
            })}
            {data?.truncated ? (
              <div className="bbs-preview-truncated-note">
                Preview truncated at 512 KiB (total file size: {formatBytes(data.totalBytes)}).
              </div>
            ) : null}
          </div>
        )}
      </div>
    </aside>
  );
}
