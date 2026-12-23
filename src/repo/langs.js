// File classification: language (name, colour, kind), generated/vendored files, and test files.
// Colours follow GitHub's linguist palette, lifted where the original is too dark for a dark HUD.
const L = (name, color, kind = 'code', hl = null) => ({ name, color, kind, hl });

const LANGS = {
  js: L('JavaScript', '#f1e05a', 'code', 'javascript'), mjs: L('JavaScript', '#f1e05a', 'code', 'javascript'), cjs: L('JavaScript', '#f1e05a', 'code', 'javascript'),
  jsx: L('JavaScript', '#f1e05a', 'code', 'javascript'), ts: L('TypeScript', '#4f8fe0', 'code', 'typescript'), mts: L('TypeScript', '#4f8fe0', 'code', 'typescript'),
  cts: L('TypeScript', '#4f8fe0', 'code', 'typescript'), tsx: L('TypeScript', '#4f8fe0', 'code', 'typescript'),
  py: L('Python', '#4b8bd6', 'code', 'python'), pyi: L('Python', '#4b8bd6', 'code', 'python'), ipynb: L('Jupyter', '#f37626', 'code', 'json'),
  java: L('Java', '#d4893a', 'code', 'java'), kt: L('Kotlin', '#a97bff', 'code', 'kotlin'), kts: L('Kotlin', '#a97bff', 'code', 'kotlin'),
  scala: L('Scala', '#e0455a', 'code', 'scala'), groovy: L('Groovy', '#4298b8', 'code', 'groovy'), gradle: L('Gradle', '#5aa4c6', 'build', 'groovy'),
  go: L('Go', '#00add8', 'code', 'go'), rs: L('Rust', '#dea584', 'code', 'rust'), c: L('C', '#9ea7b3', 'code', 'c'), h: L('C', '#9ea7b3', 'code', 'c'),
  cc: L('C++', '#f34b7d', 'code', 'cpp'), cpp: L('C++', '#f34b7d', 'code', 'cpp'), cxx: L('C++', '#f34b7d', 'code', 'cpp'), hpp: L('C++', '#f34b7d', 'code', 'cpp'),
  hh: L('C++', '#f34b7d', 'code', 'cpp'), cs: L('C#', '#3fbf4a', 'code', 'csharp'), fs: L('F#', '#b845fc', 'code', 'fsharp'),
  php: L('PHP', '#8892d6', 'code', 'php'), rb: L('Ruby', '#e0475a', 'code', 'ruby'), swift: L('Swift', '#f05138', 'code', 'swift'),
  m: L('Objective-C', '#438eff', 'code', 'objectivec'), mm: L('Objective-C', '#438eff', 'code', 'objectivec'), dart: L('Dart', '#00b4ab', 'code', 'dart'),
  lua: L('Lua', '#6f7dff', 'code', 'lua'), r: L('R', '#198ce7', 'code', 'r'), pl: L('Perl', '#39a5d6', 'code', 'perl'), pm: L('Perl', '#39a5d6', 'code', 'perl'),
  hs: L('Haskell', '#8d7ad0', 'code', 'haskell'), ex: L('Elixir', '#a97bc4', 'code', 'elixir'), exs: L('Elixir', '#a97bc4', 'code', 'elixir'),
  erl: L('Erlang', '#d6418c', 'code', 'erlang'), clj: L('Clojure', '#db5855', 'code', 'clojure'), cljs: L('Clojure', '#db5855', 'code', 'clojure'),
  elm: L('Elm', '#60b5cc', 'code', 'elm'), jl: L('Julia', '#a270ba', 'code', 'julia'), zig: L('Zig', '#ec915c', 'code', 'zig'), nim: L('Nim', '#ffc200', 'code', 'nim'),
  sol: L('Solidity', '#aa6746', 'code', null), vue: L('Vue', '#41b883', 'code', 'xml'), svelte: L('Svelte', '#ff3e00', 'code', 'xml'), astro: L('Astro', '#ff5a03', 'code', 'xml'),
  sh: L('Shell', '#89e051', 'code', 'bash'), bash: L('Shell', '#89e051', 'code', 'bash'), zsh: L('Shell', '#89e051', 'code', 'bash'), fish: L('Shell', '#89e051', 'code', 'bash'),
  ps1: L('PowerShell', '#4a8bd1', 'code', 'powershell'), bat: L('Batch', '#c1f12e', 'code', 'dos'), cmd: L('Batch', '#c1f12e', 'code', 'dos'),
  sql: L('SQL', '#e38c00', 'code', 'sql'), graphql: L('GraphQL', '#e10098', 'code', 'graphql'), gql: L('GraphQL', '#e10098', 'code', 'graphql'),
  proto: L('Protobuf', '#a8b9cc', 'code', 'protobuf'), tf: L('Terraform', '#9b6bd8', 'config', 'ini'), hcl: L('HCL', '#9b6bd8', 'config', 'ini'),
  html: L('HTML', '#e34c26', 'markup', 'xml'), htm: L('HTML', '#e34c26', 'markup', 'xml'), xhtml: L('HTML', '#e34c26', 'markup', 'xml'),
  xml: L('XML', '#4f9fd0', 'markup', 'xml'), svg: L('SVG', '#ffb13b', 'markup', 'xml'), css: L('CSS', '#9d6fd6', 'style', 'css'),
  scss: L('SCSS', '#c6538c', 'style', 'scss'), sass: L('Sass', '#c6538c', 'style', 'scss'), less: L('Less', '#5a7fbf', 'style', 'less'),
  styl: L('Stylus', '#ff6347', 'style', 'stylus'), md: L('Markdown', '#5a9be6', 'docs', 'markdown'), markdown: L('Markdown', '#5a9be6', 'docs', 'markdown'),
  mdx: L('MDX', '#fcb32c', 'docs', 'markdown'), rst: L('reStructuredText', '#8aa9c2', 'docs', null), txt: L('Text', '#9aa8b3', 'docs', 'plaintext'),
  adoc: L('AsciiDoc', '#73a0c5', 'docs', 'asciidoc'), tex: L('TeX', '#5ab4c8', 'docs', 'latex'),
  json: L('JSON', '#c2d94c', 'data', 'json'), jsonc: L('JSON', '#c2d94c', 'data', 'json'), json5: L('JSON', '#c2d94c', 'data', 'json'),
  yml: L('YAML', '#e05265', 'config', 'yaml'), yaml: L('YAML', '#e05265', 'config', 'yaml'), toml: L('TOML', '#c96a3b', 'config', 'ini'),
  ini: L('INI', '#d1dbe0', 'config', 'ini'), cfg: L('INI', '#d1dbe0', 'config', 'ini'), conf: L('Config', '#d1dbe0', 'config', 'ini'),
  env: L('Env', '#e5d559', 'config', 'bash'), properties: L('Properties', '#2a8fd6', 'config', 'properties'), csv: L('CSV', '#3fae6a', 'data', 'plaintext'),
  tsv: L('CSV', '#3fae6a', 'data', 'plaintext'), lock: L('Lockfile', '#7f8c99', 'data', null), mk: L('Makefile', '#6ab04c', 'build', 'makefile'),
  cmake: L('CMake', '#5aa0de', 'build', 'cmake'), dockerfile: L('Dockerfile', '#4f9fd0', 'build', 'dockerfile'), nix: L('Nix', '#7e7eff', 'build', 'nix'),
  png: L('Image', '#a0a8b0', 'binary'), jpg: L('Image', '#a0a8b0', 'binary'), jpeg: L('Image', '#a0a8b0', 'binary'), gif: L('Image', '#a0a8b0', 'binary'),
  webp: L('Image', '#a0a8b0', 'binary'), ico: L('Image', '#a0a8b0', 'binary'), bmp: L('Image', '#a0a8b0', 'binary'), pdf: L('PDF', '#d14b4b', 'binary'),
  woff: L('Font', '#8a8f98', 'binary'), woff2: L('Font', '#8a8f98', 'binary'), ttf: L('Font', '#8a8f98', 'binary'), otf: L('Font', '#8a8f98', 'binary'),
  zip: L('Archive', '#8a8f98', 'binary'), gz: L('Archive', '#8a8f98', 'binary'), tgz: L('Archive', '#8a8f98', 'binary'), jar: L('Archive', '#8a8f98', 'binary'),
  mp4: L('Media', '#8a8f98', 'binary'), mp3: L('Media', '#8a8f98', 'binary'), wav: L('Media', '#8a8f98', 'binary'), wasm: L('WebAssembly', '#654ff0', 'binary'),
};

const FILENAMES = {
  dockerfile: LANGS.dockerfile, makefile: LANGS.mk, gnumakefile: LANGS.mk, 'cmakelists.txt': LANGS.cmake, rakefile: LANGS.rb, gemfile: LANGS.rb,
  jenkinsfile: LANGS.groovy, procfile: L('Procfile', '#d1dbe0', 'config', 'bash'), '.gitignore': L('Git config', '#f05133', 'config', 'bash'),
  '.gitattributes': L('Git config', '#f05133', 'config', 'bash'), '.editorconfig': LANGS.ini, '.env': LANGS.env, license: L('License', '#9aa8b3', 'docs', 'plaintext'),
  'license.md': LANGS.md, readme: L('Text', '#9aa8b3', 'docs', 'plaintext'), 'requirements.txt': L('Requirements', '#4b8bd6', 'config', 'plaintext'),
  'package-lock.json': LANGS.lock, 'yarn.lock': LANGS.lock, 'pnpm-lock.yaml': LANGS.lock, 'poetry.lock': LANGS.lock, 'pipfile.lock': LANGS.lock,
  'cargo.lock': LANGS.lock, 'composer.lock': LANGS.lock, 'gemfile.lock': LANGS.lock, 'go.sum': LANGS.lock, 'bun.lockb': LANGS.lock,
};

const OTHER = L('Other', '#7f8c99', 'other');

function langOf(path) {
  const base = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  if (FILENAMES[base]) return FILENAMES[base];
  if (base.startsWith('dockerfile')) return LANGS.dockerfile;
  if (base.startsWith('.env')) return LANGS.env;
  const dot = base.lastIndexOf('.');
  return (dot > 0 && LANGS[base.slice(dot + 1)]) || OTHER;
}

const GEN_DIRS = new Set(['node_modules', 'vendor', 'third_party', 'thirdparty', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit', 'coverage',
  '__pycache__', '.venv', 'venv', 'env', 'site-packages', 'target', 'bower_components', 'jspm_packages', '.gradle', '.idea', '.vscode', 'Pods', '.terraform', 'migrations-generated']);
const GEN_FILES = /(\.min\.(js|css)|\.map|\.snap|\.pb\.go|_pb2\.py|_pb2_grpc\.py|\.generated\.\w+|\.g\.dart|\.designer\.cs|\.lock|lock\.json|lock\.yaml|go\.sum|\.bundle\.js|\.chunk\.js)$/i;

// Vendored, built or generated files: kept in the tree but left out of size, health and change-risk numbers.
function isGenerated(path) {
  const parts = path.split('/');
  if (parts.slice(0, -1).some(p => GEN_DIRS.has(p))) return true;
  return GEN_FILES.test(parts[parts.length - 1]) || langOf(path) === LANGS.lock;
}

const TEST_DIR = /(^|\/)(tests?|__tests__|spec|specs|e2e|testing|test_?utils?)\//i;
const TEST_FILE = /(^|\/)(test_[^/]+|[^/]+[._-](test|spec|tests)\.[a-z0-9]+|[^/]+_test\.(go|py|rb|exs?))$/i;
const isTest = path => TEST_DIR.test(path) || TEST_FILE.test(path);

module.exports = { LANGS, langOf, isGenerated, isTest, OTHER };
