import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'offline-shell',
      apply: 'build',
      enforce: 'post',
      generateBundle(_, bundle) {
        const assets = [
          '/',
          '/koeda.svg',
          ...Object.keys(bundle)
            .filter((file) => /\.(js|css)$/.test(file))
            .map((file) => '/' + file),
        ]
        const version = 'koeda-' + assets.join(',')
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: `
const cache = ${JSON.stringify(version)}
self.addEventListener('install', event => event.waitUntil(
  caches.open(cache).then(store => store.addAll(${JSON.stringify(assets)}))
))
self.addEventListener('activate', event => event.waitUntil(
  Promise.all([self.clients.claim(), caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('koeda-') && key !== cache).map(key => caches.delete(key))))])
))
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return
  event.respondWith(caches.open(cache).then(async store => (await store.match(event.request.mode === 'navigate' ? '/' : event.request, {ignoreSearch: true, ignoreVary: true})) || fetch(event.request)))
})`,
        })
      },
    },
  ],
})
