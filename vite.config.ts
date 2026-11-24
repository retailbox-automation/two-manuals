import { defineConfig } from 'vite';

// Test stand only (no product screens yet): `npm run dev` → http://localhost:5173/stand/
export default defineConfig({
  server: { port: 5173, strictPort: true },
});
