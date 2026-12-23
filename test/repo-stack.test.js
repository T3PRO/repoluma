const test = require('node:test');
const assert = require('node:assert/strict');
const { detectStack, depsOf, isManifest } = require('../src/repo/stack');

test('dependency names come out of every manifest type', () => {
  assert.deepEqual(depsOf('package.json', JSON.stringify({ dependencies: { react: '1' }, devDependencies: { vitest: '1' } })), ['react', 'vitest']);
  assert.deepEqual(depsOf('api/requirements.txt', 'Django==4.2  # web\n-r base.txt\npsycopg2-binary>=2.9\nboto3[crt]~=1.2\n\n'), ['Django', 'psycopg2-binary', 'boto3']);
  assert.deepEqual(depsOf('pyproject.toml', '[project]\ndependencies = [\n  "fastapi>=0.1",\n  "httpx",\n]\n[tool.poetry.dependencies]\npython = "^3.11"\nsqlalchemy = "^2"\n[tool.black]\nline-length = 88\n'), ['fastapi', 'httpx', 'sqlalchemy']);
  assert.deepEqual(depsOf('go.mod', 'module x\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.1\n\tgorm.io/gorm v1.25.0\n)\nrequire github.com/stretchr/testify v1.8.0\n'), ['github.com/gin-gonic/gin', 'gorm.io/gorm', 'github.com/stretchr/testify']);
  assert.deepEqual(depsOf('Cargo.toml', '[package]\nname = "x"\n[dependencies]\naxum = "0.7"\ntokio = { version = "1" }\n[dev-dependencies]\ninsta = "1"\n'), ['axum', 'tokio', 'insta']);
  assert.deepEqual(depsOf('pom.xml', '<project><artifactId>me</artifactId><dependency><artifactId>spring-boot-starter-web</artifactId></dependency></project>'), ['spring-boot-starter-web']);
  assert.deepEqual(depsOf('Gemfile', "source 'x'\ngem 'rails', '~> 7'\n  gem \"rspec\"\n"), ['rails', 'rspec']);
  assert.deepEqual(depsOf('package.json', '{ not json'), []);
  assert.ok(isManifest('web/package.json') && isManifest('requirements-dev.txt') && !isManifest('node_modules/x/package.json') && !isManifest('src/app.py'));
});

test('the stack names frameworks, data, tests, AI, cloud and infrastructure once each, in category order', () => {
  const stack = detectStack([
    { path: 'requirements.txt', text: 'django\ndjangorestframework\npsycopg2\ncelery\npytest\nboto3\nanthropic\nblack\n' },
    { path: 'web/package.json', text: JSON.stringify({ dependencies: { react: '1', 'react-dom': '1' }, devDependencies: { vite: '5', jest: '29' } }) },
  ], ['Dockerfile', '.github/workflows/ci.yml', 'k8s/deploy.yaml', 'infra/main.tf', 'Makefile']);
  assert.deepEqual(stack.items.map(i => `${i.cat}:${i.name}`), [
    'framework:Django', 'framework:Django REST', 'framework:React',
    'data:Celery', 'data:PostgreSQL',
    'ai:Anthropic',
    'testing:Jest', 'testing:pytest',
    'cloud:AWS',
    'infra:Docker', 'infra:GitHub Actions', 'infra:Kubernetes', 'infra:Terraform',
    'tooling:Black', 'tooling:Make', 'tooling:Vite',
  ]);
  assert.equal(stack.items.find(i => i.name === 'React').from, 'web/package.json');
  assert.equal(stack.manifests, 2);
  assert.equal(stack.deps, 12);
});
