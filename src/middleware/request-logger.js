import { appendFile, mkdir } from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const logDirectory = path.join(projectRoot, 'logs');
export const requestEvents = new EventEmitter();

requestEvents.on('request:logged', (entry) => {
  // EventEmitter callback demonstrates Node.js event-driven callbacks.
  if (process.env.NODE_ENV !== 'test') {
    process.stdout.write(`[request] ${entry}\n`);
  }
});

export function requestLogger(req, res, next) {
  const entry = `${new Date().toISOString()} ${req.method} ${req.originalUrl} ${req.ip}\n`;
  mkdir(logDirectory, { recursive: true }, (mkdirError) => {
    if (mkdirError) return next();
    appendFile(path.join(logDirectory, 'access.log'), entry, (writeError) => {
      if (!writeError) requestEvents.emit('request:logged', entry.trim());
    });
  });
  next();
}
