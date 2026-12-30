import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// Web production build has two targets:
//   npm run build         -> base /sanairo/ (GitHub Pages mirror at
//                            https://youngmaster0304.github.io/sanairo/)
//   npm run build:webapp  -> base /app/ (primary app at https://sanairo.com/app,
//                            Vercel deploy using vercel.json)
// Shared links always use https://sanairo.com/app (see src/lib/share.ts).
// Android shells load the bundled files from `/`.
export default defineConfig(({ mode }) => ({
  base: mode === 'production' ? '/sanairo/' : '/',
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      'lib': path.resolve(__dirname, './lib'),
    },
  },
  server: {
    port: 3000,
    host: true,
  },
}));
