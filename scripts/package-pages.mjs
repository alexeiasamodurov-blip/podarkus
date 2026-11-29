import { mkdir, copyFile, stat } from 'node:fs/promises';
// Publish only the static website, never source credentials or server files.
await mkdir('pages-dist/assets', { recursive:true });
for (const file of ['index.html','assets/auth.js','assets/ai.js']) {
  if ((await stat(file)).size > 25 * 1024 * 1024) throw Error('Pages asset too large');
  await copyFile(file, 'pages-dist/' + file);
}
console.log('Cloudflare Pages package prepared: 3 public files');
