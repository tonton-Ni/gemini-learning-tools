import { copyFileSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import esbuild from 'esbuild'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const dist = join(root, 'dist')

rmSync(dist, { recursive: true, force: true })
mkdirSync(dist, { recursive: true })

await Promise.all([
  esbuild.build({
    entryPoints: [join(root, 'src/background.ts')],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    outfile: join(dist, 'background.js'),
  }),
  esbuild.build({
    entryPoints: [join(root, 'src/content.ts')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    jsx: 'automatic',
    // Inline drawer.css as a plain JS string so ShadowRoot injects <style> with zero CSP/iframe issues.
    loader: { '.css': 'text' },
    outfile: join(dist, 'content.js'),
    define: { 'process.env.NODE_ENV': '"production"' },
  }),
])

copyFileSync(join(root, 'manifest.json'), join(dist, 'manifest.json'))
console.log('[build] dist/ ready — load it in chrome://extensions/')
