# 项目规则与存档契约（AGENTS.md）

本项目为本地单机版捕鱼小游戏（Web 版）。所有协作与代码改动必须遵守以下约定，质量门禁 `scripts/pre-check.mjs` 会逐项检查。

## 1. 路径与运行约定

- 后端入口：`server.js`，仅监听 `127.0.0.1`，默认端口 `3000`（可用 `PORT` 覆盖）。
- 前端页面：`public/index.html`、`public/styles.css`、`public/game.js`。
- 存档文件：`data/save.json`，UTF-8 JSON，服务重启后可读。
- 检查脚本：`scripts/pre-check.mjs`，检查路径、契约、冒烟三项。
- 启动命令：`npm start`；一键门禁：`npm run check`。
- 不部署公网、不做用户登录、不做云端存储、不做付费功能。

## 2. 存档固定字段契约

`data/save.json` 中 `records` 数组的每个对象，**只允许且必须包含**以下 5 个字段，名称与类型严格一致：

| 字段 | 类型 | 约束 |
| --- | --- | --- |
| `recordId` | string | 1–48 位，仅允许 `A-Za-z0-9_-` |
| `playerName` | string | 1–24 个字符，不能为空或纯空白 |
| `score` | integer | `0 <= score <= 1000000` |
| `goldCoin` | integer | `0 <= goldCoin <= 1000000` |
| `lastPlayAt` | string | ISO 8601 时间字符串，由服务端生成 |

**禁止写入任何额外字段**（包括日志字段、调试字段、临时标记）。请求中出现额外字段时，后端返回 `40005`，不得写入存档。

## 3. 接口约定

统一响应格式：

```json
{ "ok": true, "code": 0, "message": "ok", "data": {} }
{ "ok": false, "code": 40002, "message": "缺少 playerName", "data": null }
```

- `POST /api/save`：新建存档。请求体 `{ recordId, playerName, score, goldCoin }`；`lastPlayAt` 由服务端生成。重复 `recordId` 拒绝。
- `PUT /api/save`：更新已有存档。请求体 `{ recordId, score, goldCoin }`（`playerName` 可选）；`recordId` 不存在时拒绝。
- `GET /api/save`：查询全部存档；`GET /api/save?recordId=xxx` 查询单条存档。
- `GET /api/health`：健康检查。

## 4. 错误码

| 错误码 | 含义 |
| --- | --- |
| `40001` | 重复 `recordId`，新建存档被拒绝 |
| `40002` | 缺少 `playerName`（空或纯空白） |
| `40003` | 非法数值（负数、非整数、超出上限） |
| `40004` | 存档记录不存在，拒绝更新 |
| `40005` | 存在契约之外的额外字段 |
| `40006` | 非法 `recordId` 格式 |
| `40007` | 非法 `playerName` 长度 |
| `40008` | 请求体或请求方式不合法 |

## 5. 安全边界

- 不存放明文密钥、Token、口令。
- 服务仅监听 `127.0.0.1`，禁止 `0.0.0.0` 或公网绑定。
- 静态资源路径解析后必须位于 `public/` 内，防止目录穿越。
- 所有业务输入在服务端校验，不依赖前端校验。

## 6. 范围边界

加深项（排行榜实时聚合、完整防刷分复核、跨浏览器兼容）不计入必做；当前排行榜为固定样例数据。不做范围：公网部署、用户登录、云端存储、付费功能、复杂反作弊。
