# 🌐 线上站点压力测试 - 30秒快速指南

## ⚡ 最快方式

### 1️⃣ 用菜单工具 (最简单，推荐)

```bash
bash load-test/test-env-switcher.sh
```

**然后:**

1. 选择 "线上环境"
2. 输入你的线上 URL (例如: `https://xiaoan.app`)
3. 选择要运行的测试
4. 自动保存你的 URL，下次免输入

### 2️⃣ 直接命令 (3 秒输入)

```bash
# 替换成你的线上 URL
TEST_BASE_URL=https://xiaoan.app npx ts-node load-test/playwright-ui-test.ts
```

### 3️⃣ 编辑脚本文件 (长期使用)

编辑 `load-test/run-on-production.sh`:

```bash
PROD_URL="https://xiaoan.app"  # ← 改这里
```

然后运行:

```bash
bash load-test/run-on-production.sh
```

---

## 📊 查看结果

```bash
npm run test:load:report
```

自动打开浏览器显示仪表板。

---

## 🔥 完整示例

假设你的线上 URL 是 `https://xiaoan.app`:

```bash
# 1. 快速菜单方式（推荐首次）
bash load-test/test-env-switcher.sh

# 或者直接命令（日常使用）
TEST_BASE_URL=https://xiaoan.app npx ts-node load-test/playwright-ui-test.ts

# 2. 查看结果
npm run test:load:report
```

**整个过程:** 1 分钟就能看到完整测试报告！

---

## 💡 三种工具对比

| 工具 | 优点 | 适用场景 |
|------|------|---------|
| **菜单工具** `test-env-switcher.sh` | 交互友好，自动保存 URL | 首次使用，切换环境 |
| **直接命令** | 最快，脚本友好 | 日常测试，CI/CD |
| **脚本文件** `run-on-production.sh` | 易于编辑，可长期保存 | 定期运行 |

---

## 📍线上 URL

线上站点部署在 Azure Container Apps，正式域名是 `https://xiaoan.app`。

---

## ✅ 成功标志

运行测试后看到:

```
✅ 成功: 10 / 10 (100%)
📊 页面加载时间:
   平均: 1500ms
💬 消息响应时间:
   平均: 4500ms
```

---

**需要详细文档？** 查看 [PRODUCTION-TESTING.md](PRODUCTION-TESTING.md)
