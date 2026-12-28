'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const root = __dirname;
const mime = {
  '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.cjs':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.webp':'image/webp',
  '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.mp3':'audio/mpeg', '.wav':'audio/wav',
  '.svg':'image/svg+xml', '.woff2':'font/woff2'
};
let port = Number(process.env.PORT) || 5173;
const server = http.createServer((req, res) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch { res.writeHead(400); res.end('Solicitud no válida'); return; }
  if (pathname === '/') pathname = '/index.html';
  const file = path.resolve(root, '.' + pathname);
  if (!file.startsWith(root + path.sep) && file !== path.join(root, 'index.html')) {
    res.writeHead(403); res.end('Acceso denegado'); return;
  }
  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) { res.writeHead(404); res.end('No se encontró el archivo'); return; }
    res.writeHead(200, {'Content-Type':mime[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control':'no-cache'});
    fs.createReadStream(file).pipe(res);
  });
});
function escuchar(){
  server.once('error', e => {
    if (e.code === 'EADDRINUSE' && port < 5190) { port++; escuchar(); }
    else { console.error('No se pudo iniciar el servidor:', e.message); process.exit(1); }
  });
  server.listen(port, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${port}`;
    console.log('\nJardín disponible en ' + url);
    console.log('Deja esta ventana abierta mientras juegas. Para cerrar, pulsa Ctrl+C.\n');
    if (process.env.NO_OPEN === '1') return;
    setTimeout(() => {
      const command = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
      exec(command, () => {});
    }, 650);
  });
}
escuchar();
