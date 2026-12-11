import React from 'react';
import {
  COUPLING_RESOLUTION_PRESETS,
  RECENCY_BAND_OPTIONS,
  recencyBandColors,
  type CommunityFilterKey,
  type EvaluatedCommunityLens,
  type LegendCommunityItem,
} from '@breadboard/core/shared';
import {
  clampCouplingResolution,
  customLensId,
  MAX_COUPLING_RESOLUTION,
  MIN_COUPLING_RESOLUTION,
  type BreadboardLensPreference,
  type CommunityLensDescriptor,
  type CommunityLensId,
  type CustomCommunityScheme,
  type CustomSchemeStaleness,
} from '@breadboard/core/shared';

export interface CommunityLegendProps {
  readonly open: boolean;
  readonly lenses: readonly CommunityLensDescriptor[];
  readonly customSchemes: readonly CustomCommunityScheme[];
  readonly stalenessBySchemeId: ReadonlyMap<string, CustomSchemeStaleness>;
  readonly activeCustomScheme: CustomCommunityScheme | null;
  readonly activeCustomStaleness: CustomSchemeStaleness | null;
  readonly refreshingSchemeId: string | null;
  readonly preference: BreadboardLensPreference;
  readonly evaluated: EvaluatedCommunityLens;
  readonly items: readonly LegendCommunityItem[];
  readonly isolatedKeys: ReadonlySet<CommunityFilterKey>;
  readonly focusMode: boolean;
  readonly totalFileCount: number;
  readonly visibleFileCount: number;
  readonly recencyLoading: boolean;
  readonly recencyError: string | null;
  readonly onToggleOpen: () => void;
  readonly onClose: () => void;
  readonly onSelectLens: (lensId: CommunityLensId) => void;
  readonly onResolutionChange: (resolution: number) => void;
  readonly onRecencyBandsChange: (bands: number) => void;
  readonly onRetryRecency: () => void;
  readonly onRefreshCustomScheme: (scheme: CustomCommunityScheme) => void;
  readonly onDeleteCustomScheme: (schemeId: string) => void;
  readonly onToggleIsolate: (key: CommunityFilterKey) => void;
  readonly onClearIsolation: () => void;
}

const RESOLUTION_STEP = 0.2;

function ChevronIcon({ open }: { readonly open: boolean }) {
  return (
    <svg
      viewBox="0 0 10 10"
      width={10}
      height={10}
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={`bb-legend-chevron${open ? ' bb-legend-chevron-open' : ''}`}
    >
      <path
        d="M2.25 6.25L5 3.5L7.75 6.25"
        stroke="currentColor"
        strokeWidth={1.35}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg viewBox="0 0 14 14" width={11} height={11} fill="none" aria-hidden="true" focusable="false">
      <path
        d="M11.75 7a4.75 4.75 0 1 1-1.22-3.18M11.75 2.5v2.25H9.5"
        stroke="currentColor"
        strokeWidth={1.35}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function heatmapGradientCss(bandCount: number): string {
  const stops = recencyBandColors(bandCount);
  if (stops.length <= 1) return stops[0] ?? '#F97316';
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

function stalenessTooltip(staleness: CustomSchemeStaleness | null): string {
  if (!staleness || !staleness.isStale) return 'Matches the current workspace index';
  const lines = [`Stale: ${staleness.reason ?? 'graph changed since saved'}`];
  if (staleness.newFiles.length > 0) {
    const sample = staleness.newFiles.slice(0, 6).join(', ');
    lines.push(
      `New: ${sample}${staleness.newFiles.length > 6 ? ` (+${staleness.newFiles.length - 6} more)` : ''}`,
    );
  }
  if (staleness.removedFiles.length > 0) {
    const sample = staleness.removedFiles.slice(0, 6).join(', ');
    lines.push(
      `Removed: ${sample}${staleness.removedFiles.length > 6 ? ` (+${staleness.removedFiles.length - 6} more)` : ''}`,
    );
  }
  return lines.join('\n');
}

/**
 * Floating bottom-right community legend & lens control.
 *
 * Explicitly toggled (never auto-opened on hover) so the portrait canvas stays
 * uncluttered until needed. Supports built-in lenses, AI-saved custom schemes
 * with stale detection and 1-click prompt refresh, and non-invasive color
 * isolation without interfering with selection, wires, or Focus mode.
 */
export function CommunityLegend({
  open,
  lenses,
  customSchemes,
  stalenessBySchemeId,
  activeCustomScheme,
  activeCustomStaleness,
  refreshingSchemeId,
  preference,
  evaluated,
  items,
  isolatedKeys,
  focusMode,
  totalFileCount,
  visibleFileCount,
  recencyLoading,
  recencyError,
  onToggleOpen,
  onClose,
  onSelectLens,
  onResolutionChange,
  onRecencyBandsChange,
  onRetryRecency,
  onRefreshCustomScheme,
  onDeleteCustomScheme,
  onToggleIsolate,
  onClearIsolation,
}: CommunityLegendProps) {
  const hasIsolation = isolatedKeys.size > 0;
  const activeIsStale = Boolean(activeCustomScheme && activeCustomStaleness?.isStale);
  const isolatedItems = React.useMemo(
    () => items.filter((item) => isolatedKeys.has(item.key)),
    [items, isolatedKeys],
  );
  const isolatedFileCount = React.useMemo(
    () => isolatedItems.reduce((sum, item) => sum + item.visibleCount, 0),
    [isolatedItems],
  );
  const scopeFileCount = focusMode ? visibleFileCount : totalFileCount;

  const triggerSwatches = React.useMemo(() => {
    if (hasIsolation) {
      return isolatedItems.slice(0, 3).map((item) => ({
        key: String(item.key),
        color: item.color,
        dashed: item.dashed,
      }));
    }
    return items.slice(0, 3).map((item) => ({
      key: String(item.key),
      color: item.color,
      dashed: item.dashed,
    }));
  }, [hasIsolation, isolatedItems, items]);

  const triggerLabel = React.useMemo(() => {
    if (hasIsolation) {
      if (isolatedItems.length === 1) return isolatedItems[0]!.label;
      return `${isolatedKeys.size} isolated`;
    }
    return evaluated.label;
  }, [hasIsolation, isolatedItems, isolatedKeys.size, evaluated.label]);

  const canStepDown = preference.couplingResolution > MIN_COUPLING_RESOLUTION + 0.001;
  const canStepUp = preference.couplingResolution < MAX_COUPLING_RESOLUTION - 0.001;
  const thermalGradient = heatmapGradientCss(preference.recencyBands);
  const isRefreshingActive = Boolean(
    activeCustomScheme && refreshingSchemeId === activeCustomScheme.id,
  );

  return (
    <div
      className="bb-legend-dock"
      data-bb-legend-open={open ? 'true' : undefined}
      data-bb-legend-isolated={hasIsolation ? 'true' : undefined}
      onClick={(event) => event.stopPropagation()}
    >
      {open ? (
        <div
          className="bb-legend-popover"
          role="region"
          aria-label="Community legend and lens controls"
        >
          <div className="bb-legend-head">
            <div className="bb-legend-head-left">
              <span className="bb-legend-title">Communities</span>
              {evaluated.meta ? <span className="bb-legend-meta">{evaluated.meta}</span> : null}
            </div>
            <button
              type="button"
              className="bb-legend-close"
              onClick={onClose}
              title="Close legend (Esc)"
              aria-label="Close legend"
            >
              ×
            </button>
          </div>

          <div className="bb-legend-lenses" role="group" aria-label="Built-in community lenses">
            {lenses.map((lens) => {
              const active = preference.lensId === lens.id;
              return (
                <button
                  key={lens.id}
                  type="button"
                  className={`bb-legend-lens-btn${active ? ' bb-legend-lens-active' : ''}`}
                  aria-pressed={active}
                  disabled={!lens.available}
                  title={lens.available ? lens.description : lens.unavailableReason}
                  onClick={() => onSelectLens(lens.id)}
                >
                  {lens.label}
                </button>
              );
            })}
          </div>

          {customSchemes.length > 0 ? (
            <div className="bb-legend-custom-section" aria-label="Saved custom community schemes">
              <span className="bb-legend-custom-heading">Custom</span>
              <div className="bb-legend-custom-list" role="group" aria-label="Custom schemes">
                {customSchemes.map((scheme) => {
                  const lensId = customLensId(scheme.id);
                  const active = preference.lensId === lensId;
                  const staleness = stalenessBySchemeId.get(scheme.id) ?? null;
                  const isStale = Boolean(staleness?.isStale);
                  const chipTitle = [
                    scheme.name,
                    scheme.description || scheme.prompt,
                    isStale ? `Stale: ${staleness?.reason ?? 'updated'}` : 'Up to date',
                  ]
                    .filter(Boolean)
                    .join('\n');
                  return (
                    <div
                      key={scheme.id}
                      className={`bb-legend-custom-chip${active ? ' bb-legend-custom-chip-active' : ''}`}
                    >
                      <button
                        type="button"
                        className="bb-legend-custom-select"
                        aria-pressed={active}
                        title={chipTitle}
                        onClick={() => onSelectLens(lensId)}
                      >
                        {isStale ? (
                          <span className="bb-legend-stale-dot" aria-label="Stale" />
                        ) : null}
                        <span className="bb-legend-custom-name">{scheme.name}</span>
                      </button>
                      <button
                        type="button"
                        className="bb-legend-custom-del"
                        title={`Delete "${scheme.name}"`}
                        aria-label={`Delete custom scheme ${scheme.name}`}
                        onClick={() => onDeleteCustomScheme(scheme.id)}
                      >
                        ×
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {activeCustomScheme ? (
            <div className="bb-legend-custom-bar">
              <div className="bb-legend-custom-status-row">
                <span
                  className={`bb-legend-custom-status${activeIsStale ? ' bb-legend-custom-status-stale' : ''}`}
                  title={stalenessTooltip(activeCustomStaleness)}
                >
                  {activeIsStale ? (
                    <>
                      <span className="bb-legend-stale-dot" aria-hidden="true" />
                      <span>Stale · {activeCustomStaleness?.reason ?? 'updated'}</span>
                    </>
                  ) : (
                    <span>Up to date</span>
                  )}
                </span>
                <button
                  type="button"
                  className={`bb-legend-refresh-btn${activeIsStale ? ' bb-legend-refresh-btn-stale' : ''}`}
                  disabled={isRefreshingActive}
                  onClick={() => onRefreshCustomScheme(activeCustomScheme)}
                  title={`Re-send saved prompt to the AI agent:\n${activeCustomScheme.prompt}`}
                >
                  {isRefreshingActive ? (
                    <>
                      <span className="bb-spinner" />
                      <span>Sent…</span>
                    </>
                  ) : (
                    <>
                      <RefreshIcon />
                      <span>Refresh</span>
                    </>
                  )}
                </button>
              </div>
              <div
                className="bb-legend-custom-prompt"
                title={`Saved prompt:\n${activeCustomScheme.prompt}`}
              >
                {activeCustomScheme.description || activeCustomScheme.prompt}
              </div>
            </div>
          ) : null}

          {preference.lensId === 'coupling' ? (
            <div className="bb-legend-controls" aria-label="Clustering resolution">
              <div className="bb-legend-presets" role="group" aria-label="Resolution presets">
                {COUPLING_RESOLUTION_PRESETS.map((preset) => {
                  const active = Math.abs(preference.couplingResolution - preset.resolution) < 0.05;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      className={`bb-legend-chip${active ? ' bb-legend-chip-active' : ''}`}
                      aria-pressed={active}
                      title={`${preset.label} clusters (γ = ${preset.resolution.toFixed(1)})`}
                      onClick={() => onResolutionChange(preset.resolution)}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              <div className="bb-legend-stepper" role="group" aria-label="Fine resolution">
                <button
                  type="button"
                  className="bb-legend-step-btn"
                  disabled={!canStepDown}
                  title="Fewer, larger communities"
                  aria-label="Decrease clustering resolution"
                  onClick={() =>
                    onResolutionChange(
                      clampCouplingResolution(preference.couplingResolution - RESOLUTION_STEP),
                    )
                  }
                >
                  −
                </button>
                <span
                  className="bb-legend-step-value"
                  title="Leiden modularity resolution (higher = smaller communities)"
                >
                  γ {preference.couplingResolution.toFixed(1)}
                </span>
                <button
                  type="button"
                  className="bb-legend-step-btn"
                  disabled={!canStepUp}
                  title="More, smaller communities"
                  aria-label="Increase clustering resolution"
                  onClick={() =>
                    onResolutionChange(
                      clampCouplingResolution(preference.couplingResolution + RESOLUTION_STEP),
                    )
                  }
                >
                  +
                </button>
              </div>
            </div>
          ) : null}

          {preference.lensId === 'recency' ? (
            <div className="bb-legend-recency-controls">
              <div className="bb-legend-heatmap-scale" aria-hidden="true">
                <span className="bb-legend-scale-label">Recent</span>
                <span className="bb-legend-heatmap-bar" style={{ background: thermalGradient }} />
                <span className="bb-legend-scale-label">Older</span>
              </div>
              <div className="bb-legend-frames-row">
                <span className="bb-legend-frames-label">Timeframes</span>
                <div className="bb-legend-frames" role="group" aria-label="Recency timeframe bands">
                  {RECENCY_BAND_OPTIONS.map((count) => {
                    const active = preference.recencyBands === count;
                    return (
                      <button
                        key={count}
                        type="button"
                        className={`bb-legend-chip bb-legend-frame-btn${active ? ' bb-legend-chip-active' : ''}`}
                        aria-pressed={active}
                        title={`Split commit history into up to ${count} adaptive timeframes`}
                        onClick={() => onRecencyBandsChange(count)}
                      >
                        {count}
                      </button>
                    );
                  })}
                </div>
              </div>
              {recencyLoading ? (
                <div className="bb-legend-status" role="status">
                  <span className="bb-spinner" />
                  <span>Loading Git history…</span>
                </div>
              ) : null}
              {recencyError ? (
                <div className="bb-legend-status bb-legend-status-err" role="alert">
                  <span title={recencyError}>{recencyError}</span>
                  <button
                    type="button"
                    className="bb-legend-link"
                    onClick={onRetryRecency}
                  >
                    Retry
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {preference.lensId === 'off' ? (
            <div className="bb-legend-empty">
              Community colors are off — markers stay monochrome so wires stand out.
            </div>
          ) : items.length === 0 ? (
            <div className="bb-legend-empty">
              {preference.lensId === 'recency' && recencyLoading
                ? 'Reading file modification dates…'
                : focusMode
                  ? 'No communities in the current Focus slice.'
                  : 'No communities available for this graph.'}
            </div>
          ) : (
            <div className="bb-legend-list" role="group" aria-label="Isolate communities">
              {items.map((item) => {
                const isIsolated = isolatedKeys.has(item.key);
                const dimmedByOther = hasIsolation && !isIsolated;
                const rowTitle = [
                  item.label,
                  item.description ?? '',
                  focusMode && item.visibleCount !== item.totalCount
                    ? `${item.visibleCount} in Focus · ${item.totalCount} total`
                    : `${item.totalCount} ${item.totalCount === 1 ? 'file' : 'files'}`,
                  isIsolated ? 'Click to stop isolating' : 'Click to isolate in color',
                ]
                  .filter(Boolean)
                  .join('\n');

                return (
                  <button
                    key={item.key === null ? 'unclustered' : String(item.key)}
                    type="button"
                    className={`bb-legend-row${isIsolated ? ' bb-legend-row-isolated' : ''}${
                      dimmedByOther ? ' bb-legend-row-dimmed' : ''
                    }`}
                    aria-pressed={isIsolated}
                    title={rowTitle}
                    onClick={() => onToggleIsolate(item.key)}
                  >
                    <span
                      className="bb-legend-swatch"
                      style={{
                        borderColor: dimmedByOther ? '#94A3B8' : item.color,
                        borderStyle: item.dashed ? 'dashed' : 'solid',
                        backgroundColor:
                          !dimmedByOther && !item.dashed ? `${item.color}33` : 'transparent',
                      }}
                      aria-hidden="true"
                    />
                    <span className="bb-legend-label">{item.label}</span>
                    <span className="bb-legend-count">{item.visibleCount}</span>
                  </button>
                );
              })}
            </div>
          )}

          {preference.lensId !== 'off' && items.length > 0 ? (
            <div className="bb-legend-foot">
              {hasIsolation ? (
                <>
                  <span>
                    {isolatedFileCount} of {scopeFileCount}{' '}
                    {scopeFileCount === 1 ? 'file' : 'files'} in color
                  </span>
                  <button type="button" className="bb-legend-link" onClick={onClearIsolation}>
                    Show all
                  </button>
                </>
              ) : (
                <span>
                  {focusMode
                    ? 'Scoped to Focus · click to isolate'
                    : 'Click to isolate · others turn grey'}
                </span>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      <div
        className={`bb-legend-pill${hasIsolation ? ' bb-legend-pill-isolated' : ''}${
          activeIsStale && !hasIsolation ? ' bb-legend-pill-stale' : ''
        }`}
      >
        <button
          type="button"
          className="bb-legend-trigger"
          aria-expanded={open}
          aria-label={open ? 'Hide community legend' : `Show community legend (${evaluated.label})`}
          title={
            hasIsolation
              ? `${evaluated.label} · isolating ${triggerLabel} (click to open legend)`
              : activeIsStale
                ? `${evaluated.label} is stale (${activeCustomStaleness?.reason ?? 'updated'}) — click to open legend and refresh`
                : `${evaluated.label} lens (click to open legend)`
          }
          onClick={onToggleOpen}
        >
          {!hasIsolation && evaluated.scale === 'heatmap' ? (
            <span
              className="bb-legend-pill-gradient"
              style={{ background: thermalGradient }}
              aria-hidden="true"
            />
          ) : !hasIsolation && evaluated.scale === 'monochrome' ? (
            <span className="bb-legend-pill-dots" aria-hidden="true">
              <span
                className="bb-legend-pill-dot"
                style={{ borderColor: '#94A3B8', backgroundColor: '#94A3B833' }}
              />
            </span>
          ) : triggerSwatches.length > 0 ? (
            <span className="bb-legend-pill-dots" aria-hidden="true">
              {triggerSwatches.map((swatch) => (
                <span
                  key={swatch.key}
                  className="bb-legend-pill-dot"
                  style={{
                    borderColor: swatch.color,
                    borderStyle: swatch.dashed ? 'dashed' : 'solid',
                    backgroundColor: swatch.dashed ? 'transparent' : `${swatch.color}44`,
                  }}
                />
              ))}
            </span>
          ) : null}
          <span className="bb-legend-trigger-label">{triggerLabel}</span>
          {activeIsStale ? (
            <span className="bb-legend-stale-dot" aria-label="Stale" />
          ) : null}
          <ChevronIcon open={open} />
        </button>
        {hasIsolation ? (
          <button
            type="button"
            className="bb-legend-pill-clear"
            onClick={onClearIsolation}
            title="Clear community isolation (show all colors)"
            aria-label="Clear community isolation"
          >
            ×
          </button>
        ) : null}
      </div>
    </div>
  );
}
