// `vercel-build`: generate the plugin registry, bundle src/vercel.ts with esbuild and write
// Vercel's Build Output API v3 (.vercel/output). Why not Vercel's own Node builder: it
// transpiles file by file and keeps extensionless ESM imports (`./server`), which Node can't
// resolve at runtime, and it can't load the TS-source workspace package @phlux/config.
// Spec: https://vercel.com/docs/build-output-api/v3
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { generateRegistry } from './gen-registry';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = join(ROOT, '.vercel', 'output');
const FUNC = join(OUT, 'functions', 'index.func');

/** Function settings (seconds). Hobby plans cap maxDuration at 60. */
export const MAX_DURATION = 30;

export async function vercelBuild(): Promise<string> {
  generateRegistry(join(ROOT, 'src'));
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(FUNC, { recursive: true });

  await build({
    entryPoints: [join(ROOT, 'src', 'vercel.ts')],
    outfile: join(FUNC, 'index.mjs'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    sourcemap: true,
    logLevel: 'warning',
    // CJS deps inside an ESM bundle need `require` / `__dirname`.
    banner: {
      js: [
        "import { createRequire as __cr } from 'node:module';",
        "import { fileURLToPath as __fup } from 'node:url';",
        'const require = __cr(import.meta.url);',
        'const __filename = __fup(import.meta.url);',
        "const __dirname = __fup(new URL('.', import.meta.url));",
      ].join('\n'),
    },
  });

  const json = (path: string, data: unknown) =>
    writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
  json(join(FUNC, '.vc-config.json'), {
    runtime: 'nodejs22.x',
    handler: 'index.mjs',
    launcherType: 'Nodejs',
    shouldAddHelpers: true,
    supportsResponseStreaming: true,
    maxDuration: MAX_DURATION,
  });
  // Every path goes to the one function; the Hono app does the routing.
  // Crons (later): add `crons: [{ path, schedule }]` here, see agent/DEPLOY.md.
  json(join(OUT, 'config.json'), { version: 3, routes: [{ src: '/(.*)', dest: '/index' }] });
  return OUT;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await vercelBuild();
  console.log('vercel-build: wrote .vercel/output');
}
