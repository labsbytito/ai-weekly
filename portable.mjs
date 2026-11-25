import {cp, readFile, readdir, writeFile} from 'node:fs/promises';
import {dirname, join, relative} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const source = join(root, 'dist');
const target = process.argv[2];
if (!target) throw new Error('Pass an empty destination directory for the browser-openable build.');
await cp(source, target, {recursive:true});

async function updateLocalLinks(directory) {
  for (const entry of await readdir(directory, {withFileTypes:true})) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await updateLocalLinks(path);
    if (entry.isFile() && entry.name.endsWith('.html')) {
      const markup = (await readFile(path, 'utf8'))
        .replace(/\b(href|src|action)="\/(?!\/)([^"?#]*)([^"]*)"/g, (_match, attr, route, suffix) => {
          const local = route === '' || route.endsWith('/') ? route + 'index.html' : route;
          return `${attr}="${relative(directory, join(target, local))}${suffix}"`;
        })
        .replace('type="module" src="../archive.js"', 'defer src="../archive.js"');
      const offline = markup.replace('</body>', `<script>
        document.querySelector('.site-find')?.addEventListener('submit', (event) => {
          event.preventDefault();
          const query = new FormData(event.currentTarget).get('q');
          const destination = new URL(event.currentTarget.action);
          if (query?.trim()) destination.searchParams.set('q',query.trim());
          location.assign(destination.href);
        });
      </script></body>`);
      await writeFile(path, offline);
    }
  }
}
await updateLocalLinks(target);
const archivePath = join(target, 'archive.js');
const catalog = await readFile(join(target, 'catalog.json'), 'utf8');
const archive = (await readFile(archivePath, 'utf8'))
  .replace('return `/${kind}/${encodeURIComponent(record.id)}/`;', 'return `../${kind}/${encodeURIComponent(record.id)}/index.html`;')
  .replace('new URL(base, location.origin)', 'new URL(base, location.href)')
  .replace("history.pushState(null, '', url);", 'location.assign(url); return;')
  .replace("fetch(root.dataset.catalogUrl || '/catalog.json')\n    .then((response) => {\n      if (!response.ok) throw new Error('Archive request failed');\n      return response.json();\n    })", 'Promise.resolve(localCatalog)');
await writeFile(archivePath, `const localCatalog = ${catalog};\n${archive}`);
console.log(`Browser-openable build created. Open ${join(target,'index.html')}`);
