// Bundles the renderer pages, their lazy WebGL, PDF and syntax colour chunks, and the document worker; copies pdf.js assets.
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const shared = { bundle: true, metafile: true, format: 'esm', platform: 'browser', loader: { '.woff2': 'file', '.woff': 'file' }, assetNames: 'fonts/[name]-[hash]', logLevel: 'warning' };
const pdfjs = path.dirname(require.resolve('pdfjs-dist/package.json'));
const copy = (from, to) => fs.cpSync(path.join(pdfjs, from), path.join('bundle', 'pdfjs', to), { recursive: true });

// Preserve the notices from packages whose code or fonts were included in the generated bundles.
function copyNotices(bundles) {
  const packages = new Set([pdfjs]);
  for (const { metafile } of bundles) {
    for (const input of Object.keys(metafile.inputs)) {
      const matches = [...input.matchAll(/(?:^|\/)node_modules\/(?:@[^/]+\/)?[^/]+/g)];
      const lastPackage = matches.at(-1);
      if (lastPackage) packages.add(path.resolve(input.slice(0, lastPackage.index + lastPackage[0].length)));
    }
  }

  for (const directory of packages) {
    const { name, version } = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
    for (const filename of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!filename.isFile() || !/^(?:licen[sc]e|copying|notice|ofl)(?:[._-].*)?$/i.test(filename.name)) continue;
      const destination = path.join('bundle', 'third-party-notices', name + '@' + version);
      fs.mkdirSync(destination, { recursive: true });
      fs.copyFileSync(path.join(directory, filename.name), path.join(destination, filename.name));
    }
  }
}

Promise.all([
  esbuild.build({ ...shared, entryPoints: ['src/renderer/app.js'], outfile: 'bundle/renderer.js', external: ['./graph3d.js', './pdfview.js', './highlight.js'] }),
  esbuild.build({ ...shared, entryPoints: ['src/renderer/graph3d.js'], outfile: 'bundle/graph3d.js' }),
  esbuild.build({ ...shared, entryPoints: ['src/renderer/pdfview.js'], outfile: 'bundle/pdfview.js' }),
  esbuild.build({ ...shared, entryPoints: ['src/renderer/code/highlight.js'], outfile: 'bundle/highlight.js' }),
  esbuild.build({ ...shared, entryPoints: ['src/renderer/code/app.js'], outfile: 'bundle/code.js', external: ['./city.js', './models.js'] }),
  esbuild.build({ ...shared, entryPoints: ['src/renderer/code/city.js'], outfile: 'bundle/city.js' }),
  esbuild.build({ ...shared, entryPoints: ['src/renderer/models/view.js'], outfile: 'bundle/models.js' }),
  // The worker runs in Node inside Electron; CommonJS dependencies need a real require in an ES module bundle.
  esbuild.build({ entryPoints: ['src/docs/worker.mjs'], outfile: 'bundle/docworker.mjs', bundle: true, format: 'esm', platform: 'node', target: 'node22', metafile: true, logLevel: 'warning',
    banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" } }),
]).then(bundles => {
  copyNotices(bundles);
  copy('cmaps', 'cmaps');
  copy('standard_fonts', 'standard_fonts');
  copy('wasm', 'wasm');
  copy('legacy/build/pdf.worker.min.mjs', 'pdf.worker.min.mjs');
}).catch(e => { console.error(e.message); process.exit(1); });
