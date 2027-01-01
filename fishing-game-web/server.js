import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const DEFAULT_SAVE_FILE = path.join(ROOT, 'data', 'save.json');
const HOST = '127.0.0.1';
const MAX_BODY_BYTES = 64 * 1024;

export const RECORD_FIELDS = ['recordId', 'playerName', 'score', 'goldCoin', 'lastPlayAt'];
export const MAX_VALUE = 1000000;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,48}$/;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

export const ERRORS = {
  DUPLICATE_RECORD_ID: 40001,
  MISSING_PLAYER_NAME: 40002,
  INVALID_NUMBER: 40003,
  RECORD_NOT_FOUND: 40004,
  EXTRA_FIELD: 40005,
  INVALID_RECORD_ID: 40006,
  INVALID_PLAYER_NAME: 40007,
  INVALID_REQUEST: 40008,
  SAVE_FILE_CORRUPTED: 50001,
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function ok(res, data, status = 200, message = 'ok') {
  sendJson(res, status, { ok: true, code: 0, message, data });
}

function fail(res, code, message, status = 400) {
  sendJson(res, status, { ok: false, code, message, data: null });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('BODY_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function checkExtraFields(body, allowed) {
  const extra = Object.keys(body).filter((key) => !allowed.includes(key));
  return extra.length > 0 ? extra : null;
}

function checkNumber(value, fieldName) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_VALUE) {
    return `${fieldName} 必须为 0 到 ${MAX_VALUE} 之间的整数`;
  }
  return null;
}

function checkPlayerName(value) {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    return ERRORS.MISSING_PLAYER_NAME;
  }
  if (typeof value !== 'string' || value.trim().length > 24) {
    return ERRORS.INVALID_PLAYER_NAME;
  }
  return null;
}

function checkRecordId(value) {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    return ERRORS.INVALID_RECORD_ID;
  }
  return null;
}

function loadStore(saveFile) {
  if (!fs.existsSync(saveFile)) {
    return { records: [] };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(saveFile, 'utf8'));
    if (!parsed || !Array.isArray(parsed.records)) throw new Error('invalid shape');
    return { records: parsed.records };
  } catch {
    const err = new Error('存档文件损坏，请检查 data/save.json');
    err.code = ERRORS.SAVE_FILE_CORRUPTED;
    throw err;
  }
}

function saveStore(saveFile, store) {
  fs.mkdirSync(path.dirname(saveFile), { recursive: true });
  const tmp = `${saveFile}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, saveFile);
}

function makeRecord({ recordId, playerName, score, goldCoin, lastPlayAt }) {
  return { recordId, playerName: playerName.trim(), score, goldCoin, lastPlayAt };
}

function serveStatic(res, pathname) {
  const relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const filePath = path.resolve(PUBLIC_DIR, relative);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    fail(res, ERRORS.INVALID_REQUEST, '非法路径', 403);
    return;
  }
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    fail(res, ERRORS.INVALID_REQUEST, '资源不存在', 404);
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(filePath).pipe(res);
}

export function createAppServer(options = {}) {
  const saveFile = options.saveFile || process.env.SAVE_FILE || DEFAULT_SAVE_FILE;

  return http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url, `http://${HOST}`);
    } catch {
      fail(res, ERRORS.INVALID_REQUEST, '非法请求地址');
      return;
    }
    const pathname = url.pathname;

    if (!pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        fail(res, ERRORS.INVALID_REQUEST, '不支持的请求方法', 405);
        return;
      }
      serveStatic(res, pathname);
      return;
    }

    try {
      if (pathname === '/api/health' && req.method === 'GET') {
        ok(res, { status: 'up', host: HOST, persistence: 'json' });
        return;
      }

      if (pathname === '/api/save' && req.method === 'GET') {
        const store = loadStore(saveFile);
        const recordId = url.searchParams.get('recordId');
        if (recordId !== null) {
          const found = store.records.find((item) => item.recordId === recordId);
          if (!found) {
            fail(res, ERRORS.RECORD_NOT_FOUND, '存档记录不存在', 404);
            return;
          }
          ok(res, found);
          return;
        }
        ok(res, store.records);
        return;
      }

      if (pathname === '/api/save' && req.method === 'POST') {
        const raw = await readBody(req);
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          fail(res, ERRORS.INVALID_REQUEST, '请求体不是合法 JSON');
          return;
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          fail(res, ERRORS.INVALID_REQUEST, '请求体必须是对象');
          return;
        }
        const extra = checkExtraFields(body, ['recordId', 'playerName', 'score', 'goldCoin']);
        if (extra) {
          fail(res, ERRORS.EXTRA_FIELD, `不允许的额外字段: ${extra.join(', ')}`);
          return;
        }
        const idError = checkRecordId(body.recordId);
        if (idError) {
          fail(res, idError, 'recordId 缺失或格式非法（仅允许 1-48 位字母、数字、下划线、连字符）');
          return;
        }
        const nameError = checkPlayerName(body.playerName);
        if (nameError) {
          fail(res, nameError, nameError === ERRORS.MISSING_PLAYER_NAME ? '缺少 playerName' : 'playerName 长度不合法');
          return;
        }
        for (const field of ['score', 'goldCoin']) {
          const numError = checkNumber(body[field], field);
          if (numError) {
            fail(res, ERRORS.INVALID_NUMBER, numError);
            return;
          }
        }
        const store = loadStore(saveFile);
        if (store.records.some((item) => item.recordId === body.recordId)) {
          fail(res, ERRORS.DUPLICATE_RECORD_ID, '存档 recordId 已存在');
          return;
        }
        const record = makeRecord({
          recordId: body.recordId,
          playerName: body.playerName,
          score: body.score,
          goldCoin: body.goldCoin,
          lastPlayAt: new Date().toISOString(),
        });
        store.records.push(record);
        saveStore(saveFile, store);
        ok(res, record, 201, '存档创建成功');
        return;
      }

      if (pathname === '/api/save' && req.method === 'PUT') {
        const raw = await readBody(req);
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          fail(res, ERRORS.INVALID_REQUEST, '请求体不是合法 JSON');
          return;
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          fail(res, ERRORS.INVALID_REQUEST, '请求体必须是对象');
          return;
        }
        const extra = checkExtraFields(body, ['recordId', 'score', 'goldCoin', 'playerName']);
        if (extra) {
          fail(res, ERRORS.EXTRA_FIELD, `不允许的额外字段: ${extra.join(', ')}`);
          return;
        }
        const idError = checkRecordId(body.recordId);
        if (idError) {
          fail(res, idError, 'recordId 缺失或格式非法');
          return;
        }
        const store = loadStore(saveFile);
        const index = store.records.findIndex((item) => item.recordId === body.recordId);
        if (index === -1) {
          fail(res, ERRORS.RECORD_NOT_FOUND, '存档记录不存在，拒绝更新', 404);
          return;
        }
        if (body.playerName !== undefined) {
          const nameError = checkPlayerName(body.playerName);
          if (nameError) {
            fail(res, nameError, 'playerName 不合法');
            return;
          }
        }
        for (const field of ['score', 'goldCoin']) {
          if (body[field] !== undefined) {
            const numError = checkNumber(body[field], field);
            if (numError) {
              fail(res, ERRORS.INVALID_NUMBER, numError);
              return;
            }
          }
        }
        const current = store.records[index];
        const updated = makeRecord({
          recordId: current.recordId,
          playerName: body.playerName !== undefined ? body.playerName : current.playerName,
          score: body.score !== undefined ? body.score : current.score,
          goldCoin: body.goldCoin !== undefined ? body.goldCoin : current.goldCoin,
          lastPlayAt: new Date().toISOString(),
        });
        store.records[index] = updated;
        saveStore(saveFile, store);
        ok(res, updated, 200, '存档更新成功');
        return;
      }

      fail(res, ERRORS.INVALID_REQUEST, '接口不存在或请求方法不支持', 404);
    } catch (err) {
      if (err.code === ERRORS.SAVE_FILE_CORRUPTED) {
        fail(res, ERRORS.SAVE_FILE_CORRUPTED, err.message, 500);
        return;
      }
      if (err.message === 'BODY_TOO_LARGE') {
        fail(res, ERRORS.INVALID_REQUEST, '请求体过大');
        return;
      }
      fail(res, ERRORS.INVALID_REQUEST, '服务处理请求失败', 500);
    }
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT) || 3000;
  const server = createAppServer();
  server.listen(port, HOST, () => {
    console.log(`捕鱼小游戏已启动: http://${HOST}:${port}`);
    console.log(`存档文件: ${process.env.SAVE_FILE || DEFAULT_SAVE_FILE}`);
  });
}
