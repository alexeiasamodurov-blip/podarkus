import { mkdir, copyFile, stat } from 'node:fs/promises';
// Publish only the static website, never source credentials or server files.
await mkdir('pages-dist/assets', { recursive:true });
import wrapping from '../worker/wrapping.json' with { type: 'json' };
const files = ['index.html','assets/auth.js','assets/ai.js', ...Object.values(wrapping).map(p=>'assets/wrap-'+p.id+'.jpg')];
for (const file of files) {
  if ((await stat(file)).size > 25 * 1024 * 1024) throw Error('Pages asset too large');
  await copyFile(file, 'pages-dist/' + file);
}
console.log('Cloudflare Pages package prepared: '+files.length+' public files');
