import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative base so the build works on GitHub Pages project sites (/<repo>/).
export default defineConfig({
  base: './',
  plugins: [react()],
});
