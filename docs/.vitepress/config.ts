import { defineConfig } from 'vitepress';
import { copyWams, serveWams } from '../../scripts/vite-wams.ts';
import { communityWamsImportMap } from '../../packages/wams/src/community.ts';

export default defineConfig({
  title: 'Toneflix Studio',
  description: 'The studio engine for the web: multitrack audio editing that feels like a desktop DAW, in any browser app.',
  base: process.env.DOCS_BASE || '/',
  cleanUrls: true,
  appearance: 'dark',
  lastUpdated: true,
  head: [['meta', { name: 'theme-color', content: '#0a0c10' }]],
  // The import map for the Wimmics community plugins goes first in <head>, before
  // VitePress's own module scripts, since browsers read an import map only before modules load
  transformHtml: (html) => html.replace('<head>', `<head><script type="importmap">${JSON.stringify(communityWamsImportMap())}</script>`),
  // The curated plugins, served at wams/ for the playground and home page
  buildEnd: (site) => copyWams(site.outDir),
  vite: {
    plugins: [serveWams()],
    // Use package sources, so the docs never need a build of the library first.
    resolve: { conditions: ['@toneflix/source'] },
    ssr: { resolve: { conditions: ['@toneflix/source'], externalConditions: ['@toneflix/source'] } },
  },
  themeConfig: {
    nav: [
      { text: 'Guide', link: '/guide/getting-started' },
      { text: 'API', link: '/api/timeline' },
      { text: 'Playground', link: '/playground' },
    ],
    sidebar: [
      {
        text: 'Guide',
        items: [
          { text: 'Getting started', link: '/guide/getting-started' },
          { text: 'Packages', link: '/guide/packages' },
          { text: 'Editing', link: '/guide/editing' },
          { text: 'Waveforms', link: '/guide/waveforms' },
          { text: 'Playback', link: '/guide/playback' },
          { text: 'Automation', link: '/guide/automation' },
          { text: 'Markers and tempo', link: '/guide/arrangement' },
          { text: 'Plugins', link: '/guide/plugins' },
          { text: 'Instruments and notes', link: '/guide/instruments' },
          { text: 'Recording', link: '/guide/recording' },
          { text: 'Toolbar and controls', link: '/guide/controls' },
          { text: 'Undo history', link: '/guide/history' },
          { text: 'Styling and headers', link: '/guide/styling' },
          { text: 'Saving projects', link: '/guide/saving' },
          { text: 'Project files and other DAWs', link: '/guide/projects' },
          { text: 'Browser and library', link: '/guide/browser' },
          { text: 'Sync with DAWs', link: '/guide/sync' },
        ],
      },
      {
        text: 'API',
        items: [
          { text: 'StudioTimeline', link: '/api/timeline' },
          { text: 'Model and history', link: '/api/model' },
          { text: 'Edits', link: '/api/edits' },
          { text: 'Waveforms', link: '/api/waveforms' },
          { text: 'Playback and controls', link: '/api/audio' },
          { text: 'Plugins', link: '/api/plugins' },
          { text: 'Recording', link: '/api/recorder' },
        ],
      },
      { text: 'Playground', link: '/playground' },
    ],
    socialLinks: [
      { icon: 'github', link: 'https://github.com/toneflix/studio' },
      { icon: 'npm', link: 'https://www.npmjs.com/package/@toneflix/studio' },
    ],
    editLink: { pattern: 'https://github.com/toneflix/studio/edit/main/docs/:path' },
    search: { provider: 'local' },
    footer: { message: 'Released under the MIT License.' },
  },
});
