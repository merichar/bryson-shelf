import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://merichar.org',
  base: '/made-in-america/',
  trailingSlash: 'always',
  output: 'static',
  build: { format: 'directory' },
});
