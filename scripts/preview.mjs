import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { repoRoot } from './content.mjs';

const root = path.join(repoRoot, 'dist');
const port = Number(process.env.PORT || 4173);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

function sendFile(res, file) {
  res.writeHead(200, {
    'content-type': types[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'cache-control': 'no-store',
  });
  createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  const rel = decodeURIComponent(url.pathname);
  const file = path.resolve(root, `.${rel}`);
  if (file !== root && !file.startsWith(`${root}${path.sep}`)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  let info;
  try {
    info = await stat(file);
  } catch {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  if (info.isDirectory()) {
    if (!rel.endsWith('/')) {
      res.writeHead(308, { Location: `${rel}/` });
      res.end();
      return;
    }
    const index = path.join(file, 'index.html');
    try {
      await stat(index);
    } catch {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    sendFile(res, index);
    return;
  }
  sendFile(res, file);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`http://127.0.0.1:${port}`);
});
