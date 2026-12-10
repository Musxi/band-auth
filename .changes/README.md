# 待发版的更新碎片

每完成一个值得记录的改动，在这个目录新建一个文件。每条改动一个独立文件，多台机器、多个窗口同时写也不会冲突。
发版时 `node scripts/release.mjs` 会把这些文件归档进根目录 `CHANGELOG.md`，然后删除它们。

## 怎么建

```bash
node scripts/release.mjs --new-change fixed login-popup "修复社交登录弹窗回调后不关闭的问题"
```

或手工创建 `YYYYMMDD-HHmm-<主题>.md`（北京时间）：

```markdown
---
type: fixed
---
修复社交登录弹窗回调后不关闭的问题。

- 上线动作：无（或：需执行 D1 迁移 0xxx、需新增环境变量 XXX）
- 下游影响：无（或：使用本 SDK 的站点需同步到新版本）
```

- `type` 只能是 `added` / `changed` / `fixed` / `security` / `removed` / `deprecated`。
- 第一行是一句话摘要；后面的上线动作、下游影响尽量写清楚，让下游仓库的人五秒内看懂要不要配合。
- **这是公开仓库，不要写任何私有项目、客户、私有站点的名字，也不要写密钥。**
