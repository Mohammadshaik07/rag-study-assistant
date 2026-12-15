import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild-wasm';

const outDir = path.resolve('dist');
fs.mkdirSync(outDir, { recursive: true });

const watch = process.argv.includes('--watch');

const options = {
  entryPoints: ['src/main.jsx'],
  bundle: true,
  outdir: 'dist',
  entryNames: 'assets/[name]',
  assetNames: 'assets/[name]-[hash]',
  format: 'esm',
  jsx: 'automatic',
  minify: !watch,
  sourcemap: watch,
  define: {
    'process.env.NODE_ENV': JSON.stringify(watch ? 'development' : 'production')
  }
};

function copyHtml() {
  const html = fs.readFileSync('index.html', 'utf8').replace(
    '<script type="module" src="/src/main.jsx"></script>',
    '<link rel="stylesheet" href="/assets/main.css" />\n    <script type="module" src="/assets/main.js"></script>'
  );
  fs.writeFileSync(path.join(outDir, 'index.html'), html);
}

copyHtml();

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  console.log('Watching frontend assets with esbuild-wasm...');
} else {
  await esbuild.build(options);
  console.log('Built frontend assets to dist/ with esbuild-wasm.');
  process.exit(0);
}
