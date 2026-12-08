import type { JSX } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './auth/AuthProvider.js';
import { ErrorBoundary } from './components/ErrorBoundary.js';
import { AppRoutes } from './AppRoutes.js';
import { AppThemeProvider } from './theme/AppThemeProvider.js';

/** Application root: M3 theme → error boundary → router → auth context → routes. */
export function App(): JSX.Element {
  return (
    <AppThemeProvider>
      <ErrorBoundary>
        <BrowserRouter>
          <AuthProvider>
            <AppRoutes />
          </AuthProvider>
        </BrowserRouter>
      </ErrorBoundary>
    </AppThemeProvider>
  );
}
