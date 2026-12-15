import { defineConfig } from 'astro/config';

// GitHub Pages serves a project site under /<repo>/; a custom domain serves it at /.
// The deploy workflow passes both values, so nothing here needs editing when the domain changes.
export default defineConfig({
  site: process.env.SITE_URL || 'https://ripi-cardano.github.io',
  base: process.env.BASE_PATH || '/',
  trailingSlash: 'ignore',
});
