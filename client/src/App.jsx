import { useState } from 'react';
import { RouterProvider } from 'react-router/dom';
import { ThemeProvider } from './features/theme/ThemeProvider.jsx';
import { AuthProvider } from './features/auth/AuthProvider.jsx';
import { createAppRouter } from './app/router.jsx';
import { env } from './config/env.js';

function ConfigError({ message }) {
  return (
    <div className="mx-auto max-w-xl px-6 py-20">
      <h1 className="font-display text-3xl font-bold uppercase text-ink">Configuration error</h1>
      <p className="mt-3 text-ink-2">{message}. Set them in the hosting environment and rebuild.</p>
    </div>
  );
}

export function App() {
  const [router] = useState(createAppRouter);
  if (env.configError) return <ConfigError message={env.configError} />;
  return (
    <ThemeProvider>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </ThemeProvider>
  );
}
