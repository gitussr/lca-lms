import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
// Roboto (M3 typeface), self-hosted, Latin subset, regular + medium only — keeps the
// first load small for low-bandwidth students; system fonts show until it arrives.
import '@fontsource/roboto/latin-400.css';
import '@fontsource/roboto/latin-500.css';

const container = document.getElementById('root');
if (!container) throw new Error('Root container #root not found');

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
