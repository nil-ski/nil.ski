// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { satteri } from '@astrojs/markdown-satteri';
import { stripLeadingTitle } from './src/lib/strip-title.mjs';
import { pruneOriginals } from './src/lib/prune-originals.mjs';
import { imageRights } from './src/lib/image-rights.mjs';

export default defineConfig({
  site: 'https://nil.ski',
  output: 'static',
  integrations: [
    sitemap(),
    pruneOriginals(),
    // Runs after pruning: write a rights statement into every published image
    imageRights({
      creator: 'Nils',
      rights: `© ${new Date().getFullYear()} Nils. All rights reserved. Not licensed for AI/ML training.`,
      webStatement: 'https://nil.ski/about#rights',
    }),
  ],
  image: {
    // Photos in posts get a responsive srcset instead of one full-size file
    layout: 'constrained',
    breakpoints: [480, 800, 1200, 1600, 2400],
  },
  markdown: {
    processor: satteri({ mdastPlugins: [stripLeadingTitle] }),
    shikiConfig: { theme: 'github-light' },
  },
});
