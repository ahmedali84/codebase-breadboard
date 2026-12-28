import React from 'react';
import { createRoot } from 'react-dom/client';
import { StandaloneApp } from './StandaloneApp.js';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(<StandaloneApp />);
}
