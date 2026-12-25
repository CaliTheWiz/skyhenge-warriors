import { defineConfig } from 'vite';

export default defineConfig({
  base: './', // relative links, so the build works at any address or sub-folder
  publicDir: 'public', // holds _headers and nothing else; every asset is generated in code
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    minify: 'esbuild',
    chunkSizeWarningLimit: 1200, // three.js and the game ship as one file
  },
  esbuild: {
    drop: ['console', 'debugger'],
  },
});
