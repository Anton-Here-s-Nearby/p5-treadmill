import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { Writable } from 'node:stream';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import p5Lessons from '../vite-plugin-p5-lessons.js';

// ---------- вспомогательные функции ----------

class FakeResponse extends Writable {
  constructor(done) {
    super();
    this.statusCode = 200;
    this.headers = {};
    this.chunks = [];
    this.on('finish', () =>
      done({
        status: this.statusCode,
        headers: this.headers,
        text: Buffer.concat(this.chunks).toString('utf8'),
      }),
    );
  }
  setHeader(name, value) {
    this.headers[name.toLowerCase()] = value;
  }
  _write(chunk, _enc, cb) {
    this.chunks.push(Buffer.from(chunk));
    cb();
  }
}

function startServer(root) {
  const plugin = p5Lessons();
  plugin.configResolved({ root });

  const watcher = new EventEmitter();
  const reloads = [];
  let middleware;

  plugin.configureServer({
    watcher,
    ws: { send: (message) => reloads.push(message) },
    transformIndexHtml: async (_url, html) => html,
    middlewares: { use: (fn) => (middleware = fn) },
  });

  const get = (url) =>
    new Promise((resolve, reject) => {
      const res = new FakeResponse(resolve);
      middleware({ url }, res, (err) => (err ? reject(err) : resolve({ passedToVite: true })));
    });

  return { get, watcher, reloads };
}

function makeProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'p5-studio-'));
  const write = (rel, text) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  write('lessons/01-hello/sketch.js', 'function setup() {}\nfunction draw() {}\n');
  write('lessons/01-hello/data.json', '{"own": true}');
  write('lessons/02-extra/sketch.js', 'function setup() {}\n');
  write('lessons/notes/readme.txt', 'нет sketch.js, не урок');
  write('node_modules/p5/lib/p5.min.js', '/* fake p5 */');
  write('node_modules/p5/translations/en/extracted.json', '{"fes": "english"}');
  return { root, write };
}

// ---------- 1. Проект запускается ----------

describe('сервер уроков', () => {
  let project;
  let server;

  beforeEach(() => {
    project = makeProject();
    server = startServer(project.root);
  });

  afterEach(() => {
    fs.rmSync(project.root, { recursive: true, force: true });
  });

  it('главная страница показывает только папки с sketch.js', async () => {
    const page = await server.get('/');
    expect(page.status).toBe(200);
    expect(page.text).toContain('/lessons/01-hello/');
    expect(page.text).toContain('/lessons/02-extra/');
    expect(page.text).not.toContain('/lessons/notes/');
  });

  it('страница урока подключает p5, затем sketch.js', async () => {
    const page = await server.get('/lessons/01-hello/');
    expect(page.status).toBe(200);
    const p5At = page.text.indexOf('src="/__p5/p5.js"');
    const sketchAt = page.text.indexOf('src="/lessons/01-hello/sketch.js"');
    expect(p5At).toBeGreaterThan(-1);
    expect(sketchAt).toBeGreaterThan(p5At);
  });

  it('в списке на странице урока выбран текущий урок', async () => {
    const page = await server.get('/lessons/02-extra/');
    expect(page.text).toMatch(/<option value="\/lessons\/02-extra\/" selected>/);
  });

  it('адрес без слэша перенаправляется на адрес со слэшем', async () => {
    const page = await server.get('/lessons/01-hello');
    expect(page.status).toBe(302);
    expect(page.headers.location).toBe('/lessons/01-hello/');
  });

  it('sketch.js отдаётся как JavaScript', async () => {
    const file = await server.get('/lessons/01-hello/sketch.js');
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toContain('text/javascript');
    expect(file.text).toContain('function setup()');
  });

  it('p5 отдаётся из node_modules', async () => {
    const lib = await server.get('/__p5/p5.js');
    expect(lib.status).toBe(200);
    expect(lib.text).toContain('fake p5');
  });

  it('неизвестный урок и выход из папки уроков не обслуживаются', async () => {
    expect((await server.get('/lessons/nope/')).passedToVite).toBe(true);
    expect((await server.get('/lessons/notes/')).passedToVite).toBe(true);
    expect((await server.get('/lessons/01-hello/..%2F..%2Fpackage.js')).passedToVite).toBe(true);
  });

  it('p5 получает английские сообщения вместо 404 для файла языка', async () => {
    for (const lang of ['ru', 'en-GB']) {
      const res = await server.get(`/lessons/01-hello/${lang}.json`);
      expect(res.status).toBe(200);
      expect(res.text).toContain('english');
    }
  });

  it('собственные json-файлы урока не подменяются', async () => {
    const res = await server.get('/lessons/01-hello/data.json');
    expect(res.passedToVite).toBe(true);
  });

  // ---------- 2. Изменения подхватываются ----------

  it('изменение файла урока перезагружает страницу', () => {
    const file = path.join(project.root, 'lessons', '01-hello', 'sketch.js');
    server.watcher.emit('change', file);
    expect(server.reloads).toEqual([{ type: 'full-reload', path: '*' }]);
  });

  it('изменение файла вне lessons страницу не перезагружает', () => {
    server.watcher.emit('change', path.join(project.root, 'package.json'));
    expect(server.reloads).toHaveLength(0);
  });

  it('новый урок появляется в списке без перезапуска сервера', async () => {
    project.write('lessons/03-new/sketch.js', 'function setup() {}\n');
    server.watcher.emit('add', path.join(project.root, 'lessons', '03-new', 'sketch.js'));
    expect(server.reloads).toHaveLength(1);
    const page = await server.get('/');
    expect(page.text).toContain('/lessons/03-new/');
  });
});

// ---------- 3. Настоящий проект ----------

describe('настоящий проект', () => {
  const root = process.cwd();
  const lessonsDir = path.join(root, 'lessons');

  const lessons = fs.existsSync(lessonsDir)
    ? fs
        .readdirSync(lessonsDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && fs.existsSync(path.join(lessonsDir, d.name, 'sketch.js')))
        .map((d) => d.name)
    : [];

  it('есть хотя бы один урок', () => {
    expect(lessons.length).toBeGreaterThan(0);
  });

  it.each(lessons)('урок %s определяет setup() и draw()', (name) => {
    const code = fs.readFileSync(path.join(lessonsDir, name, 'sketch.js'), 'utf8');
    expect(code).toMatch(/function\s+setup\s*\(/);
    expect(code).toMatch(/function\s+draw\s*\(/);
  });

  it('p5 установлен и содержит файл библиотеки', () => {
    const lib = ['lib/p5.min.js', 'lib/p5.js'].find((f) =>
      fs.existsSync(path.join(root, 'node_modules', 'p5', f)),
    );
    expect(lib, 'нет node_modules/p5/lib/p5.min.js, выполни npm install').toBeTruthy();
  });

  it('типы p5 для подсказок VS Code на месте и указаны в jsconfig.json', () => {
    const config = JSON.parse(fs.readFileSync(path.join(root, 'jsconfig.json'), 'utf8'));
    expect(config.include.join(' ')).toContain('lessons/**/*.js');
    // Файлы из node_modules нужно перечислять в "files": из "include" их убирает "exclude"
    const typeFiles = (config.files || []).filter((p) => p.endsWith('.d.ts'));
    expect(typeFiles.length, 'в jsconfig.json нет .d.ts файлов в "files"').toBeGreaterThan(0);
    for (const rel of typeFiles) {
      expect(fs.existsSync(path.join(root, rel)), `нет файла ${rel}`).toBe(true);
    }
  });
});
