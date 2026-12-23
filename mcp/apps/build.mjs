import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const messages = {};
for (const locale of ['en', 'zh', 'ja']) {
  const { Tools, IndexNow, McpApps } = JSON.parse(read(`../../i18n/messages/${locale}.json`));
  const { sitemapViewer, robotsTxtChecker, redirectChecker } = Tools;
  for (const tool of [sitemapViewer, robotsTxtChecker, redirectChecker]) delete tool.article;
  messages[locale] = { sitemapViewer, robotsTxtChecker, redirectChecker, IndexNow, McpApps };
}

const { outputFiles } = await build({
  absWorkingDir: import.meta.dirname,
  entryPoints: ['main.ts'],
  bundle: true,
  minify: true,
  charset: 'utf8',
  write: false,
  target: 'es2022',
  define: { MESSAGES: JSON.stringify(messages) },
});

// A string module lets both Next.js and the standalone tsc build ship the same resource.
const html = read('app.html')
  .replace('<!-- logo -->', () => read('../../public/logo.svg'))
  .replace('<!-- script -->', () => `<script>${outputFiles[0].text}</script>`);
mkdirSync(new URL('../dist/', import.meta.url), { recursive: true });
writeFileSync(new URL('../dist/apps.ts', import.meta.url),
  `export const appHtml: string = ${JSON.stringify(html)};\n`);
