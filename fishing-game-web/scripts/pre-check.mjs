import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAppServer, RECORD_FIELDS, MAX_VALUE } from '../server.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];

function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, pass: true, detail: detail || '' });
    console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  } catch (err) {
    results.push({ name, pass: false, detail: err.message });
    console.log(`FAIL  ${name} — ${err.message}`);
  }
}

async function checkAsync(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, pass: true, detail: detail || '' });
    console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  } catch (err) {
    results.push({ name, pass: false, detail: err.message });
    console.log(`FAIL  ${name} — ${err.message}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function startServer(saveFile) {
  return new Promise((resolve, reject) => {
    const server = createAppServer({ saveFile });
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, base: `http://127.0.0.1:${server.address().port}` });
    });
    server.on('error', reject);
  });
}

function stopServer(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

async function request(base, method, pathname, body) {
  const res = await fetch(base + pathname, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json();
  return { status: res.status, json };
}

console.log('=== 捕鱼小游戏质量门禁 (pre-check) ===\n');
console.log('[1/3] 路径与安全边界检查');

check('交付路径齐全', () => {
  const required = [
    'server.js',
    'package.json',
    'AGENTS.md',
    'README.md',
    'data/save.json',
    'public/index.html',
    'public/styles.css',
    'public/game.js',
    'scripts/pre-check.mjs',
  ];
  const missing = required.filter((rel) => !fs.existsSync(path.join(ROOT, rel)));
  assert(missing.length === 0, `缺少文件: ${missing.join(', ')}`);
  return `${required.length} 个路径存在`;
});

check('服务仅监听本机', () => {
  const code = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  assert(!/listen\([^)]*0\.0\.0\.0/.test(code), '检测到公网绑定 0.0.0.0');
  assert(code.includes("const HOST = '127.0.0.1'"), '未声明 127.0.0.1 本机监听');
  return 'HOST = 127.0.0.1';
});

check('无明文密钥', () => {
  const files = ['server.js', 'package.json', 'AGENTS.md', 'README.md', 'public/index.html', 'public/styles.css', 'public/game.js', 'scripts/pre-check.mjs'];
  const pattern = /(api[_-]?key|secret[_-]?key|access[_-]?token|password)\s*[:=]\s*['"][^'"]{6,}['"]/i;
  for (const rel of files) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert(!pattern.test(content), `${rel} 疑似存在明文密钥`);
  }
  return '扫描 8 个源码/文档文件通过';
});

console.log('\n[2/3] 存档字段契约检查');

check('save.json 字段严格符合契约', () => {
  const store = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'save.json'), 'utf8'));
  assert(Array.isArray(store.records), 'save.json 缺少 records 数组');
  for (const record of store.records) {
    const keys = Object.keys(record);
    assert(keys.length === RECORD_FIELDS.length, `字段数量不符: ${keys.join(', ')}`);
    for (const field of RECORD_FIELDS) {
      assert(keys.includes(field), `缺少字段 ${field}`);
    }
    assert(typeof record.recordId === 'string' && /^[A-Za-z0-9_-]{1,48}$/.test(record.recordId), 'recordId 类型或格式非法');
    assert(typeof record.playerName === 'string' && record.playerName.trim().length > 0 && record.playerName.trim().length <= 24, 'playerName 非法');
    assert(Number.isInteger(record.score) && record.score >= 0 && record.score <= MAX_VALUE, 'score 非法');
    assert(Number.isInteger(record.goldCoin) && record.goldCoin >= 0 && record.goldCoin <= MAX_VALUE, 'goldCoin 非法');
    assert(typeof record.lastPlayAt === 'string' && !Number.isNaN(Date.parse(record.lastPlayAt)), 'lastPlayAt 非法');
  }
  return `${store.records.length} 条记录，字段固定为 ${RECORD_FIELDS.join('/')}`;
});

check('契约文档与脚本字段一致', () => {
  const doc = fs.readFileSync(path.join(ROOT, 'AGENTS.md'), 'utf8');
  for (const field of RECORD_FIELDS) {
    assert(doc.includes(field), `AGENTS.md 缺少字段说明 ${field}`);
  }
  return 'AGENTS.md 覆盖全部 5 个字段';
});

console.log('\n[3/3] 接口冒烟与持久化检查');

const tempSaveFile = path.join(os.tmpdir(), `fishing-precheck-${process.pid}.json`);
let running = null;

try {
  await checkAsync('服务启动与健康检查', async () => {
    running = await startServer(tempSaveFile);
    const res = await request(running.base, 'GET', '/api/health');
    assert(res.status === 200 && res.json.ok && res.json.code === 0, '健康检查失败');
    return running.base;
  });

  await checkAsync('POST 新建存档返回约定字段', async () => {
    const res = await request(running.base, 'POST', '/api/save', {
      recordId: 'smoke-001',
      playerName: '冒烟玩家',
      score: 1200,
      goldCoin: 800,
    });
    assert(res.status === 201 && res.json.ok, `新建失败: ${res.json.message}`);
    const keys = Object.keys(res.json.data);
    assert(keys.length === RECORD_FIELDS.length && RECORD_FIELDS.every((f) => keys.includes(f)), `返回字段不符: ${keys.join(', ')}`);
    return 'recordId/playerName/score/goldCoin/lastPlayAt';
  });

  await checkAsync('失败路径：重复 ID 40001', async () => {
    const res = await request(running.base, 'POST', '/api/save', {
      recordId: 'smoke-001', playerName: '另一玩家', score: 10, goldCoin: 10,
    });
    assert(res.json.code === 40001, `期望 40001，实际 ${res.json.code}`);
  });

  await checkAsync('失败路径：缺少昵称 40002', async () => {
    const res = await request(running.base, 'POST', '/api/save', {
      recordId: 'smoke-002', playerName: '   ', score: 10, goldCoin: 10,
    });
    assert(res.json.code === 40002, `期望 40002，实际 ${res.json.code}`);
  });

  await checkAsync('失败路径：负数金币 / 超大分数 40003', async () => {
    const neg = await request(running.base, 'POST', '/api/save', {
      recordId: 'smoke-003', playerName: '玩家C', score: 10, goldCoin: -5,
    });
    assert(neg.json.code === 40003, `负数金币未被拦截: ${neg.json.code}`);
    const big = await request(running.base, 'POST', '/api/save', {
      recordId: 'smoke-004', playerName: '玩家D', score: MAX_VALUE + 1, goldCoin: 10,
    });
    assert(big.json.code === 40003, `超大分数未被拦截: ${big.json.code}`);
  });

  await checkAsync('失败路径：额外字段 40005', async () => {
    const res = await request(running.base, 'POST', '/api/save', {
      recordId: 'smoke-005', playerName: '玩家E', score: 10, goldCoin: 10, debugLog: 'should-not-exist',
    });
    assert(res.json.code === 40005, `期望 40005，实际 ${res.json.code}`);
  });

  await checkAsync('GET 查询存档', async () => {
    const res = await request(running.base, 'GET', '/api/save?recordId=smoke-001');
    assert(res.status === 200 && res.json.data.score === 1200, '查询结果不一致');
  });

  await checkAsync('PUT 更新已有存档', async () => {
    const res = await request(running.base, 'PUT', '/api/save', {
      recordId: 'smoke-001', score: 3600, goldCoin: 2200,
    });
    assert(res.status === 200 && res.json.data.score === 3600 && res.json.data.goldCoin === 2200, '更新结果不一致');
    const keys = Object.keys(res.json.data);
    assert(keys.length === RECORD_FIELDS.length, `更新后字段数异常: ${keys.join(', ')}`);
  });

  await checkAsync('PUT 拒绝不存在记录 40004', async () => {
    const res = await request(running.base, 'PUT', '/api/save', {
      recordId: 'not-exist', score: 100, goldCoin: 100,
    });
    assert(res.json.code === 40004, `期望 40004，实际 ${res.json.code}`);
  });

  await checkAsync('服务重启后持久化可读', async () => {
    await stopServer(running.server);
    running = await startServer(tempSaveFile);
    const res = await request(running.base, 'GET', '/api/save?recordId=smoke-001');
    assert(res.status === 200 && res.json.data.score === 3600 && res.json.data.goldCoin === 2200, '重启后数据丢失');
  });
} finally {
  if (running) await stopServer(running.server);
  if (fs.existsSync(tempSaveFile)) fs.unlinkSync(tempSaveFile);
}

const passed = results.filter((r) => r.pass).length;
console.log(`\n=== 门禁结果: ${passed}/${results.length} PASS ===`);
if (passed !== results.length) {
  console.log('未通过项: ' + results.filter((r) => !r.pass).map((r) => r.name).join(', '));
  process.exit(1);
}
