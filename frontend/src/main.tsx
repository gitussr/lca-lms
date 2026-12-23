import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
// Google Sans, self-hosted: one variable file covers weights 400–700, and the browser
// only downloads the alphabets a page uses. System fonts show until it arrives.
import '@fontsource-variable/google-sans/wght.css';

const container = document.getElementById('root');
if (!container) throw new Error('Root container #root not found');

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
