import { defineConfig } from 'vite';

// The app (index.html → src/web/main.ts) and the developer test stand (stand/index.html).
// `npm run dev` → http://localhost:5173/ (app) and /stand/ (stand).
export default defineConfig({
  server: { port: 5173, strictPort: true },
  build: {
    // The developer stand is built only on request (STAND=1), so Hosting serves the app alone.
    rollupOptions: { input: process.env.STAND === '1' ? { app: 'index.html', stand: 'stand/index.html' } : { app: 'index.html' } },
  },
});
