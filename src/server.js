import { createReadStream } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

/**
 * Handle returned by the local static file server.
 *
 * @typedef {object} LocalServerHandle
 * @property {string} origin
 * @property {() => Promise<void>} close
 */

/**
 * @param {string} input
 * @param {string} cwd
 * @returns {Promise<boolean>}
 */
export async function isLocalFile(input, cwd) {
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(input)) return false;
  const candidate = path.resolve(cwd, input);
  try {
    const fileStat = await stat(candidate);
    return fileStat.isFile();
  } catch {
    return false;
  }
}

/**
 * @param {string} rootDirectory
 * @returns {Promise<LocalServerHandle>}
 */
export async function createLocalServer(rootDirectory) {
  const root = path.resolve(rootDirectory);
  await access(root);
  const rootReal = await realpath(root);

  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      const pathname = decodeURIComponent(url.pathname);
      const requested = path.resolve(root, `.${pathname}`);
      const requestedReal = await realpath(requested);

      if (!requestedReal.startsWith(`${rootReal}${path.sep}`) && requestedReal !== rootReal) {
        response.writeHead(403);
        response.end('Forbidden');
        return;
      }

      const fileStat = await stat(requestedReal);
      if (!fileStat.isFile()) {
        response.writeHead(404);
        response.end('Not found');
        return;
      }

      response.writeHead(200, {
        'Content-Length': fileStat.size,
        'Content-Type': contentType(requestedReal)
      });
      createReadStream(requestedReal).pipe(response);
    } catch {
      response.writeHead(404);
      response.end('Not found');
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('local server did not return a TCP address');
  }
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close() {
      return new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
  };
}

/**
 * @param {string} filePath
 * @returns {string}
 */
function contentType(filePath) {
  switch (path.extname(filePath).toLowerCase()) {
    case '.css':
      return 'text/css; charset=utf-8';
    case '.gif':
      return 'image/gif';
    case '.html':
    case '.htm':
      return 'text/html; charset=utf-8';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.js':
      return 'text/javascript; charset=utf-8';
    case '.json':
      return 'application/json; charset=utf-8';
    case '.png':
      return 'image/png';
    case '.svg':
      return 'image/svg+xml';
    default:
      return 'application/octet-stream';
  }
}
