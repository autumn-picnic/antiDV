# 回复等待状态与失败兜底（2026-12-15）

## 前端已完成

- `readChatStream` 接收 `stage` 事件，并**忽略未知事件**（不再报「回复事件顺序无效」）。重复的 `start` 仍会报错。
- 等待文案不预测总时长：当前显示什么只取决于已发生的事件（`start`、`stage`、推理片段）和已经等了多久，每条至少停留 700ms，只往前走；12 秒、25 秒各有一句安抚文案，25 秒时出现「停止回复」。
- 「已隐去 N 处个人信息」只在后端报告 `redacted_count > 0` 时显示，数字与后端报告一致；没有计数或计数为 0 时不显示。
- 生成失败、创建会话失败、输入超过 4000 字时，用户消息都保留在对话中，小安用固定兜底文案回复（优先使用后端随错误返回的 `fallback`；没有时引用后端已审文案，见下文「兜底文案来源」）。未到达服务器的消息标「未送达」。
- 推理过程在回复完成后才可展开。

## 后端契约（待实现）

上线顺序：先发布本前端，再让后端开始发送 `stage`。

```text
event: stage
data: {"conversation_id":"…","response_id":"…","stage":"understand|protect|prepare|compose|check","redacted_count":2}
```

| stage | 时机 | 前端文案 |
| --- | --- | --- |
| understand | 开始脱敏／安全判断 | 小安在读你的消息… |
| protect | 脱敏完成；`redacted_count` 为实际隐去数量（可为 0） | 同上，另显示「已隐去 N 处个人信息」（N>0） |
| prepare | 路由与知识依据载入 | 在整理能帮到你的信息… |
| compose | 开始生成 | 在想怎么说更清楚… |
| check | Output Guard 重新生成 | 再核对一遍，确保说法准确… |

禁止在 `stage` 里放 `capsule_title`、`capsule_id`、`safety_level` 或任何话题信息；前端会丢弃这些字段，但它们仍会出现在网络日志里。`stage` 必须在第一个 `delta` 和 `debug` 之前发送，之后发送的会被忽略。

## 兜底文案来源

前端不保存兜底文案副本。`scripts/sync-fixed-fallback.mjs` 在构建前读取后端仓库的
`tech/chatflow/poc/fixed-fallback.json`，只取 `enabled`、`version`、`message`，校验后写入
`lib/chat/fixed-fallback.generated.json`（已加入 `.gitignore`）。`pnpm dev` / `pnpm build` 会先检查该文件，
缺失或无效时直接失败，不沿用旧文案。后端 `enabled=false` 时，前端只保留用户消息，不显示兜底回复。

- CI：部署与 Speech acceptance 工作流用 secret `XIAOAN_BACKEND_READ_TOKEN`（仅对后端仓库有 Contents 只读权限）
  读取 `autumn-picnic/xiaoan@main`。
- 本地：`XIAOAN_BACKEND_DIR=/path/to/xiaoan pnpm sync:fallback`，或设置 `XIAOAN_BACKEND_TOKEN` 后运行同一命令。
- 后端改文案后，前端需要重新部署才会生效（可在 GitHub Actions 手动运行部署工作流）。
