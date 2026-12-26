// Vite-плагин для уроков p5.js: одна папка = один урок = одна страница.
//
//   lessons/
//     01-hello/sketch.js      <- обычный код p5.js (глобальный режим)
//     02-particles/sketch.js
//
// Плагин сам создаёт:
//   /                        страницу со списком уроков
//   /lessons/<имя>/          страницу урока (p5 + sketch.js + список уроков сверху)
// и перезагружает страницу при изменении любого файла в lessons/.
// Только для разработки (npm run dev).

import fs from 'node:fs';
import path from 'node:path';

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const STYLE = `
  html, body { margin: 0; padding: 0; }
  body { background: #2b3040; color: #ddd; font-family: system-ui, sans-serif; }
  nav, .box { padding: 10px 16px; background: #161a26; }
  nav a { color: #8fb4ff; margin-right: 16px; text-decoration: none; }
  select { font-size: 16px; padding: 4px 8px; }
  .box { background: none; max-width: 640px; }
  li { margin: 6px 0; } li a { color: #8fb4ff; }
  main { margin: 0; padding: 1px; }
  canvas { display: block; outline: 1px solid #7f8bb8; }
`;
export default function p5Lessons({ dir = 'lessons', title = 'Студия p5.js' } = {}) {
  const route = '/' + dir.replace(/^\/+|\/+$/g, '');
  let root = process.cwd();

  const lessonsDir = () => path.join(root, dir);

  const listLessons = () => {
    if (!fs.existsSync(lessonsDir())) return [];
    return fs
      .readdirSync(lessonsDir(), { withFileTypes: true })
      .filter((d) => d.isDirectory() && fs.existsSync(path.join(lessonsDir(), d.name, 'sketch.js')))
      .map((d) => d.name)
      .sort();
  };

  const findP5 = () =>
    ['lib/p5.min.js', 'lib/p5.js']
      .map((f) => path.join(root, 'node_modules', 'p5', f))
      .find((f) => fs.existsSync(f));

  const findTranslation = () =>
    ['en', 'en-US']
      .map((l) => path.join(root, 'node_modules', 'p5', 'translations', l, 'extracted.json'))
      .find((f) => fs.existsSync(f));

  const options = (names, current) =>
    names
      .map((n) => `<option value="${route}/${encodeURIComponent(n)}/"${n === current ? ' selected' : ''}>${esc(n)}</option>`)
      .join('');

  const indexPage = (names) => `<!doctype html>
<html lang="ru"><head><meta charset="UTF-8"><title>${esc(title)}</title><style>${STYLE}</style></head>
<body><div class="box">
  <h1>${esc(title)}</h1>
  ${
    names.length
      ? `<p>Выбери урок:</p>
  <select onchange="if (this.value) location.href = this.value">
    <option value="">—</option>${options(names)}
  </select>
  <ul>${names.map((n) => `<li><a href="${route}/${encodeURIComponent(n)}/">${esc(n)}</a></li>`).join('')}</ul>`
      : `<p>Уроков пока нет. Создай файл <code>${esc(dir)}/01-hello/sketch.js</code>.</p>`
  }
</div></body></html>`;

  const lessonPage = (names, name) => `<!doctype html>
<html lang="ru"><head><meta charset="UTF-8"><title>${esc(name)} · ${esc(title)}</title><style>${STYLE}</style></head>
<body>
<nav><a href="/">← Все уроки</a>
  <select onchange="location.href = this.value">${options(names, name)}</select></nav>
<script src="/__p5/p5.js"></script>
<script src="${route}/${encodeURIComponent(name)}/sketch.js"></script>
</body></html>`;

  const send = (res, code, type, body) => {
    res.statusCode = code;
    res.setHeader('Content-Type', type + '; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(body);
  };

  return {
    name: 'p5-lessons',
    apply: 'serve',

    configResolved(config) {
      root = config.root;
    },

    configureServer(server) {
      const reload = (file) => {
        if (path.resolve(file).startsWith(lessonsDir() + path.sep)) {
          server.ws.send({ type: 'full-reload', path: '*' });
        }
      };
      server.watcher.on('change', reload);
      server.watcher.on('add', reload);
      server.watcher.on('unlink', reload);
      server.watcher.on('unlinkDir', reload);

      server.middlewares.use(async (req, res, next) => {
        try {
          const url = decodeURIComponent((req.url || '').split('?')[0]);
          const html = async (src) =>
            send(res, 200, 'text/html', await server.transformIndexHtml(req.url, src));

          if (url === '/' || url === '/index.html') return await html(indexPage(listLessons()));

          if (url === '/__p5/p5.js') {
            const file = findP5();
            if (!file) {
              return send(res, 500, 'text/plain',
                'Не найден node_modules/p5/lib/p5.min.js. Выполни: npm install p5');
            }
            res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
            return fs.createReadStream(file).pipe(res);
          }

          if (url.startsWith(route + '/')) {
            const parts = url.slice(route.length + 1).split('/');
            const name = parts[0];
            const names = listLessons();

            if (names.includes(name)) {
              if (parts.length === 1) {
                res.statusCode = 302;
                res.setHeader('Location', `${route}/${encodeURIComponent(name)}/`);
                return res.end();
              }
              if (parts.length === 2 && parts[1] === '') return await html(lessonPage(names, name));

              // p5 2.x при запуске ищет ./<язык>.json (например ru.json, en-GB.json).
              // Если такого файла нет, отдаём английские сообщения из пакета p5.
              const langFile = parts.length === 2 && /^([a-z]{2,3}(-[A-Za-z0-9]+)*)\.json$/.test(parts[1]);
              if (langFile && !fs.existsSync(path.resolve(lessonsDir(), name, parts[1]))) {
                const file = findTranslation();
                if (file) return send(res, 200, 'application/json', fs.readFileSync(file));
              }

              if (parts.length === 2 && parts[1].endsWith('.js')) {
                const file = path.resolve(lessonsDir(), name, parts[1]);
                if (file.startsWith(lessonsDir() + path.sep) && fs.existsSync(file)) {
                  return send(res, 200, 'text/javascript', fs.readFileSync(file));
                }
              }
            }
          }
          next();
        } catch (err) {
          next(err);
        }
      });
    },
  };
}
