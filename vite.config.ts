import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

// SvelteKit 3 takes all project config here (svelte.config.js is no longer used).
export default defineConfig({
  plugins: [
    sveltekit({
      preprocess: vitePreprocess(),
      // Static site for GitHub Pages on a custom domain (served at root).
      adapter: adapter({
        pages: 'build',
        assets: 'build',
        fallback: '404.html',
        precompress: false,
        strict: true
      }),
      paths: { base: '' }
    })
  ]
});
