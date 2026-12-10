import { spawnSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import tailwind from '@tailwindcss/vite'

const dist = new URL('../dist/', import.meta.url)
rmSync(dist, { recursive: true, force: true })
const tsc = new URL('../node_modules/typescript/bin/tsc', import.meta.url)
const result = spawnSync(process.execPath, [fileURLToPath(tsc), '--project', 'tsconfig.json'], { stdio: 'inherit' })
if (result.status !== 0) process.exit(result.status ?? 1)
await build({
  configFile: false,
  plugins: [tailwind()],
  build: {
    emptyOutDir: false,
    rolldownOptions: { input: 'styles.css', output: { assetFileNames: 'styles[extname]' } },
  },
})
