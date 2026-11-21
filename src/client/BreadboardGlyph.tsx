import React from 'react';

export function BreadboardGlyph({ size = 16 }: { readonly size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      style={{ display: 'block', flexShrink: 0 }}
    >
      <line x1="6" y1="4" x2="6" y2="20" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.5" strokeLinecap="round" />
      <line x1="12" y1="4" x2="12" y2="20" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.5" strokeLinecap="round" />
      <line x1="18" y1="4" x2="18" y2="20" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M 7.5 7 C 9.5 7, 9.5 12, 10.5 12" stroke="#38bdf8" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M 13.5 12 C 15.5 12, 15.5 17, 16.5 17" stroke="#f59e0b" strokeWidth="1.7" strokeLinecap="round" />
      <rect x="4.5" y="5.5" width="3" height="3" rx="0.8" fill="currentColor" />
      <rect x="4.5" y="15.5" width="3" height="3" rx="0.8" fill="currentColor" fillOpacity="0.5" />
      <rect x="10.5" y="10.5" width="3" height="3" rx="0.8" fill="currentColor" />
      <rect x="16.5" y="5.5" width="3" height="3" rx="0.8" fill="currentColor" fillOpacity="0.5" />
      <rect x="16.5" y="15.5" width="3" height="3" rx="0.8" fill="currentColor" />
    </svg>
  );
}
