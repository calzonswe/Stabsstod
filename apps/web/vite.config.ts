import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  build: {
    // The map libraries (maplibre-gl, terra-draw, pmtiles) sit in their own
    // on-demand chunk (~1.0 MB). The warning should fire only on real growth.
    chunkSizeWarningLimit: 1100,
  },
  plugins: [
    tailwindcss(),
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeManifestIcons: false,
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2,webmanifest}'],
        // Safety margin only; scripts/check-precache.mjs is the real guard.
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: /^https?:\/\/.*\/api\/.*/,
            handler: 'NetworkOnly',
            options: {
              cacheName: 'api-cache',
            },
          },
        ],
      },
      devOptions: {
        enabled: true,
        type: 'module',
      },
      manifest: {
        id: '/',
        name: 'Stabsstöd',
        short_name: 'Stabsstöd',
        description: 'Incident management staff support system',
        start_url: '/',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#4f46e5',
        orientation: 'any',
        scope: '/',
        lang: 'sv',
        dir: 'ltr',
        categories: ['utilities', 'productivity'],
        icons: [
          {
            src: '/pwa-192x192.svg',
            sizes: '192x192',
            type: 'image/svg+xml',
            purpose: 'any'
          },
          {
            src: '/pwa-512x512.svg',
            sizes: '512x512',
            type: 'image/svg+xml',
            purpose: 'any'
          },
          {
            src: '/pwa-maskable-192x192.svg',
            sizes: '192x192',
            type: 'image/svg+xml',
            purpose: 'maskable'
          },
          {
            src: '/pwa-maskable-512x512.svg',
            sizes: '512x512',
            type: 'image/svg+xml',
            purpose: 'maskable'
          }
        ],
        screenshots: [
          {
            src: '/pwa-screenshot-1280x720.svg',
            sizes: '1280x720',
            type: 'image/svg+xml',
            label: 'Stabsstöd - Incident workspace'
          }
        ],
        shortcuts: [
          {
            name: 'Insatser',
            short_name: 'Insatser',
            url: '/incidents',
            icons: [{ src: '/pwa-192x192.svg', sizes: '192x192' }]
          }
        ]
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/testSetup.ts'],
    passWithNoTests: true,
    resolve: {
      alias: {
        '@stabsstod/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
      },
    },
  },
});
