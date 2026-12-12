/// <reference types="vitest/config" />
import { copyFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Builds the app as ONE self-contained HTML file: the JS bundle (with the
 * analysis worker inlined as a Blob), the CSS (with the fonts inlined as data
 * URIs) and the icon all live inside it. Browsers refuse to load separate
 * script, worker and font files for a page opened straight from disk
 * (file://), so this is what makes a double-click work. The file is written
 * to dist/index.html and copied to Contour.html in the project root.
 */
function singleFileApp(): Plugin {
  let outDir = 'dist';
  return {
    name: 'contour-single-file',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    generateBundle(_options, bundle) {
      const page = Object.values(bundle).find((f) => f.type === 'asset' && f.fileName === 'index.html');
      if (!page || page.type !== 'asset') return;
      let html = String(page.source);
      for (const file of Object.values(bundle)) {
        const escaped = file.fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (file.type === 'chunk' && file.isEntry) {
          // `</script` inside the code would end the inline element early.
          const code = file.code.replace(/<\/script/gi, '<\\/script');
          html = html.replace(new RegExp(`<script type="module" crossorigin src="[^"]*${escaped}"></script>`), () => `<script type="module">${code}</script>`);
          delete bundle[file.fileName];
        } else if (file.type === 'asset' && file.fileName.endsWith('.css')) {
          html = html.replace(new RegExp(`<link rel="stylesheet" crossorigin href="[^"]*${escaped}">`), () => `<style>${String(file.source)}</style>`);
          delete bundle[file.fileName];
        }
      }
      const icon = readFileSync(resolve(import.meta.dirname, 'public/favicon.svg'));
      html = html
        .replace(/href="[^"]*favicon\.svg"/, `href="data:image/svg+xml;base64,${icon.toString('base64')}"`)
        // The dev entry's "opened from disk → go to Contour.html" redirect isn't needed in the built app.
        .replace(/<!-- file-redirect:start -->[\s\S]*?<!-- file-redirect:end -->\s*/, '');
      const leftovers = Object.keys(bundle).filter((f) => f !== 'index.html');
      if (leftovers.length) this.error(`single-file build: files were not inlined: ${leftovers.join(', ')}`);
      page.source = html;
    },
    closeBundle() {
      copyFileSync(resolve(outDir, 'index.html'), resolve(import.meta.dirname, 'Contour.html'));
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), singleFileApp()],
  // Classic (IIFE) worker: Chrome refuses module workers from Blob URLs on pages opened from disk.
  worker: { format: 'iife' },
  build: {
    assetsInlineLimit: () => true, // fonts → data URIs
    cssCodeSplit: false,
    modulePreload: false,
    copyPublicDir: false, // the icon is inlined
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
