import { defineConfig } from 'vite';

// Test stand only (no product screens yet): `npm run dev` → http://localhost:5173/stand/
// Builds to dist/stand/; manual sections (tools/slice_manual.py) go to public/manuals/.
export default defineConfig({
  server: { port: 5173, strictPort: true },
  build: {
    rollupOptions: { input: { stand: 'stand/index.html' } },
  },
});
