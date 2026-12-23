// Tech stack radar: frameworks, data stores, test tools, AI libraries, cloud and tooling, read from package
// manifests and infrastructure files. Pure; unit tested.
const C = (name, cat) => ({ name, cat });
const KNOWN = {
  // web and app frameworks
  django: C('Django', 'framework'), djangorestframework: C('Django REST', 'framework'), flask: C('Flask', 'framework'), fastapi: C('FastAPI', 'framework'),
  starlette: C('Starlette', 'framework'), tornado: C('Tornado', 'framework'), aiohttp: C('aiohttp', 'framework'), uvicorn: C('Uvicorn', 'framework'), gunicorn: C('Gunicorn', 'framework'),
  streamlit: C('Streamlit', 'framework'), express: C('Express', 'framework'), koa: C('Koa', 'framework'), fastify: C('Fastify', 'framework'), '@hapi/hapi': C('hapi', 'framework'),
  '@nestjs/core': C('NestJS', 'framework'), next: C('Next.js', 'framework'), nuxt: C('Nuxt', 'framework'), react: C('React', 'framework'), 'react-dom': C('React', 'framework'),
  'react-native': C('React Native', 'framework'), vue: C('Vue', 'framework'), '@angular/core': C('Angular', 'framework'), svelte: C('Svelte', 'framework'),
  '@sveltejs/kit': C('SvelteKit', 'framework'), astro: C('Astro', 'framework'), electron: C('Electron', 'framework'), 'solid-js': C('Solid', 'framework'),
  rails: C('Rails', 'framework'), sinatra: C('Sinatra', 'framework'), 'laravel/framework': C('Laravel', 'framework'), 'symfony/framework-bundle': C('Symfony', 'framework'),
  'spring-boot-starter-web': C('Spring Boot', 'framework'), 'spring-boot-starter': C('Spring Boot', 'framework'), 'github.com/gin-gonic/gin': C('Gin', 'framework'),
  'github.com/labstack/echo/v4': C('Echo', 'framework'), 'github.com/gofiber/fiber/v2': C('Fiber', 'framework'), 'actix-web': C('Actix Web', 'framework'),
  axum: C('Axum', 'framework'), rocket: C('Rocket', 'framework'), tokio: C('Tokio', 'framework'), tailwindcss: C('Tailwind CSS', 'framework'), 'three': C('three.js', 'framework'),
  // data
  sqlalchemy: C('SQLAlchemy', 'data'), psycopg2: C('PostgreSQL', 'data'), 'psycopg2-binary': C('PostgreSQL', 'data'), psycopg: C('PostgreSQL', 'data'), asyncpg: C('PostgreSQL', 'data'),
  pg: C('PostgreSQL', 'data'), mysqlclient: C('MySQL', 'data'), pymysql: C('MySQL', 'data'), mysql2: C('MySQL', 'data'), pymongo: C('MongoDB', 'data'), mongoose: C('MongoDB', 'data'),
  mongodb: C('MongoDB', 'data'), redis: C('Redis', 'data'), ioredis: C('Redis', 'data'), celery: C('Celery', 'data'), 'kafka-python': C('Kafka', 'data'), 'confluent-kafka': C('Kafka', 'data'),
  kafkajs: C('Kafka', 'data'), pika: C('RabbitMQ', 'data'), amqplib: C('RabbitMQ', 'data'), elasticsearch: C('Elasticsearch', 'data'), '@elastic/elasticsearch': C('Elasticsearch', 'data'),
  '@prisma/client': C('Prisma', 'data'), prisma: C('Prisma', 'data'), typeorm: C('TypeORM', 'data'), sequelize: C('Sequelize', 'data'), knex: C('Knex', 'data'), 'drizzle-orm': C('Drizzle', 'data'),
  'gorm.io/gorm': C('GORM', 'data'), diesel: C('Diesel', 'data'), sqlx: C('SQLx', 'data'), pandas: C('pandas', 'data'), numpy: C('NumPy', 'data'), polars: C('Polars', 'data'),
  alembic: C('Alembic', 'data'), 'django-redis': C('Redis', 'data'), sqlite3: C('SQLite', 'data'), 'better-sqlite3': C('SQLite', 'data'),
  // testing
  pytest: C('pytest', 'testing'), 'pytest-django': C('pytest', 'testing'), coverage: C('coverage.py', 'testing'), hypothesis: C('Hypothesis', 'testing'), jest: C('Jest', 'testing'),
  vitest: C('Vitest', 'testing'), mocha: C('Mocha', 'testing'), chai: C('Chai', 'testing'), cypress: C('Cypress', 'testing'), '@playwright/test': C('Playwright', 'testing'),
  playwright: C('Playwright', 'testing'), '@testing-library/react': C('Testing Library', 'testing'), supertest: C('SuperTest', 'testing'), junit: C('JUnit', 'testing'),
  'junit-jupiter': C('JUnit', 'testing'), rspec: C('RSpec', 'testing'), 'phpunit/phpunit': C('PHPUnit', 'testing'), 'github.com/stretchr/testify': C('testify', 'testing'),
  // AI and ML
  openai: C('OpenAI', 'ai'), anthropic: C('Anthropic', 'ai'), '@anthropic-ai/sdk': C('Anthropic', 'ai'), langchain: C('LangChain', 'ai'), 'langchain-core': C('LangChain', 'ai'),
  llamaindex: C('LlamaIndex', 'ai'), 'llama-index': C('LlamaIndex', 'ai'), transformers: C('Transformers', 'ai'), torch: C('PyTorch', 'ai'), tensorflow: C('TensorFlow', 'ai'),
  'scikit-learn': C('scikit-learn', 'ai'), sklearn: C('scikit-learn', 'ai'), keras: C('Keras', 'ai'), 'sentence-transformers': C('Sentence Transformers', 'ai'), xgboost: C('XGBoost', 'ai'),
  // cloud and observability
  boto3: C('AWS', 'cloud'), botocore: C('AWS', 'cloud'), 'aws-sdk': C('AWS', 'cloud'), '@aws-sdk/client-s3': C('AWS', 'cloud'), 'google-cloud-storage': C('Google Cloud', 'cloud'),
  '@google-cloud/storage': C('Google Cloud', 'cloud'), 'azure-storage-blob': C('Azure', 'cloud'), '@azure/storage-blob': C('Azure', 'cloud'), 'firebase-admin': C('Firebase', 'cloud'),
  firebase: C('Firebase', 'cloud'), 'sentry-sdk': C('Sentry', 'cloud'), '@sentry/node': C('Sentry', 'cloud'), '@sentry/react': C('Sentry', 'cloud'), 'prometheus-client': C('Prometheus', 'cloud'),
  'prometheus_client': C('Prometheus', 'cloud'), 'opentelemetry-api': C('OpenTelemetry', 'cloud'), '@opentelemetry/api': C('OpenTelemetry', 'cloud'), stripe: C('Stripe', 'cloud'),
  // tooling
  typescript: C('TypeScript', 'tooling'), eslint: C('ESLint', 'tooling'), prettier: C('Prettier', 'tooling'), webpack: C('webpack', 'tooling'), vite: C('Vite', 'tooling'),
  esbuild: C('esbuild', 'tooling'), '@babel/core': C('Babel', 'tooling'), black: C('Black', 'tooling'), ruff: C('Ruff', 'tooling'), flake8: C('flake8', 'tooling'), mypy: C('mypy', 'tooling'),
  'pre-commit': C('pre-commit', 'tooling'), pylint: C('Pylint', 'tooling'), 'electron-builder': C('electron-builder', 'tooling'), turbo: C('Turborepo', 'tooling'), nx: C('Nx', 'tooling'),
  pydantic: C('Pydantic', 'tooling'), requests: C('Requests', 'tooling'), httpx: C('HTTPX', 'tooling'), axios: C('Axios', 'tooling'), lodash: C('Lodash', 'tooling'),
};

const norm = name => name.trim().toLowerCase().replace(/_/g, '-');
const known = name => KNOWN[name] || KNOWN[norm(name)] || (/^spring-boot-starter/.test(name) ? KNOWN['spring-boot-starter'] : null);

// Dependency names per manifest type.
function depsOf(path, text) {
  const base = path.split('/').pop().toLowerCase();
  try {
    if (base === 'package.json') {
      const j = JSON.parse(text);
      return [...Object.keys(j.dependencies || {}), ...Object.keys(j.devDependencies || {}), ...Object.keys(j.peerDependencies || {})];
    }
    if (base === 'composer.json') return Object.keys(JSON.parse(text).require || {});
  } catch {
    return [];
  }
  if (/^requirements.*\.(txt|in)$/.test(base) || base === 'constraints.txt') {
    return text.split('\n').map(l => l.replace(/#.*$/, '').trim()).filter(l => l && !l.startsWith('-')).map(l => l.split(/[\s=<>~!;[]/)[0]).filter(Boolean);
  }
  if (base === 'pyproject.toml' || base === 'pipfile') {
    const names = [];
    for (const m of text.matchAll(/^\s*["']([A-Za-z0-9_.-]+)\s*(?:[<>=~!;[\]].*)?["']\s*,?\s*$/gm)) names.push(m[1]);
    let table = false;
    for (const line of text.split('\n')) {
      if (/^\s*\[/.test(line)) table = /^\s*\[(tool\.poetry\.(dev-|group\.[\w-]+\.)?dependencies|packages|dev-packages)\]/.test(line);
      else if (table) { const m = /^\s*([A-Za-z0-9_.-]+)\s*=/.exec(line); if (m && m[1] !== 'python') names.push(m[1]); }
    }
    return names;
  }
  if (base === 'go.mod') return [...text.matchAll(/^\s*(?:require\s+)?([\w.-]+\.[a-z]{2,}\/[\w./-]+)\s+v[\d.]+/gm)].map(m => m[1]);
  if (base === 'cargo.toml') {
    const names = [];
    let table = false;
    for (const line of text.split('\n')) {
      if (/^\s*\[/.test(line)) table = /^\s*\[(dev-|build-)?dependencies\]/.test(line);
      else if (table) { const m = /^\s*([A-Za-z0-9_-]+)\s*=/.exec(line); if (m) names.push(m[1]); }
    }
    return names;
  }
  if (base === 'pom.xml') return [...text.matchAll(/<artifactId>\s*([\w.-]+)\s*<\/artifactId>/g)].slice(1).map(m => m[1]);
  if (/^build\.gradle(\.kts)?$/.test(base)) return [...text.matchAll(/["']([\w.-]+):([\w.-]+)(?::[\w.-]+)?["']/g)].map(m => m[2]);
  if (base === 'gemfile') return [...text.matchAll(/^\s*gem\s+["']([\w-]+)["']/gm)].map(m => m[1]);
  return [];
}

const MANIFEST = /(^|\/)(package\.json|composer\.json|requirements[^/]*\.(txt|in)|constraints\.txt|pyproject\.toml|Pipfile|go\.mod|Cargo\.toml|pom\.xml|build\.gradle(\.kts)?|Gemfile)$/i;
const isManifest = path => MANIFEST.test(path) && !/(^|\/)(node_modules|vendor|third_party)\//.test(path);

// Infrastructure from file names alone.
function infraOf(paths) {
  const found = new Map();
  const add = (name, cat = 'infra') => found.set(name, { name, cat, from: 'files' });
  for (const p of paths) {
    const base = p.split('/').pop().toLowerCase();
    if (base === 'dockerfile' || base.startsWith('dockerfile.')) add('Docker');
    if (/^(docker-)?compose(\.[\w-]+)?\.ya?ml$/.test(base)) add('Docker Compose');
    if (p.startsWith('.github/workflows/')) add('GitHub Actions');
    if (base === '.gitlab-ci.yml') add('GitLab CI');
    if (base === 'jenkinsfile') add('Jenkins');
    if (base === 'chart.yaml') add('Helm');
    if (/(^|\/)(k8s|kubernetes|manifests)\//.test(p) && /\.ya?ml$/.test(base)) add('Kubernetes');
    if (base.endsWith('.tf')) add('Terraform');
    if (base === 'serverless.yml') add('Serverless');
    if (base === 'nginx.conf' || /nginx/.test(base) && base.endsWith('.conf')) add('NGINX');
    if (base === 'vercel.json') add('Vercel');
    if (base === 'netlify.toml') add('Netlify');
    if (base === 'procfile') add('Heroku');
    if (base === 'makefile') add('Make', 'tooling');
  }
  return [...found.values()];
}

// manifests: [{ path, text }]; paths: every file path. Returns found items, each named once.
function detectStack(manifests, paths) {
  const found = new Map();
  let deps = 0;
  for (const m of manifests) {
    for (const d of depsOf(m.path, m.text)) {
      deps++;
      const k = known(d);
      if (k && !found.has(k.name)) found.set(k.name, { ...k, from: m.path });
    }
  }
  for (const item of infraOf(paths)) if (!found.has(item.name)) found.set(item.name, item);
  const order = ['framework', 'data', 'ai', 'testing', 'cloud', 'infra', 'tooling'];
  return { items: [...found.values()].sort((a, b) => order.indexOf(a.cat) - order.indexOf(b.cat) || a.name.localeCompare(b.name)), manifests: manifests.length, deps };
}

module.exports = { detectStack, depsOf, isManifest, infraOf };
