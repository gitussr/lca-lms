import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
// Hanken Grotesk, self-hosted: one variable file covers every weight, and the browser
// only downloads the alphabets a page uses. System fonts show until it arrives.
import '@fontsource-variable/hanken-grotesk/wght.css';

const container = document.getElementById('root');
if (!container) throw new Error('Root container #root not found');

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
