import React from 'react';
import { createRoot } from 'react-dom/client';
import { DemoApp } from './DemoApp.js';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(<DemoApp />);
}
