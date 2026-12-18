# cc-statusline

Claude Code 桌面端的状态条 mod。它在输入框上方画两行，用图标和颜色显示当前会话的模型、上下文、缓存、费用、速度和额度，配色跟随桌面端的浅色或深色主题。

![浅色和深色主题下的状态条](docs/preview.png)

## 显示内容

第一行：

| 图标 | 内容 | 例子 |
| --- | --- | --- |
| 星芒 | 模型与思考等级 | `Opus 5.5 (High)` |
| 分支 | git 分支；`*` 有未提交修改，`↑` 未推送的提交数，后面是相对 HEAD 的增删行数 | `main* · ↑1 · +128 −34` |
| 圆环 | 上下文占用百分比 · 已用 token | `42% · 84k` |
| 数据库 | 最近一次请求的缓存命中率 · 缓存过期倒计时 | `98% hit · 4m` |
| 美元 | 本会话费用估算 | `$1.86` |

第二行：

| 图标 | 内容 | 例子 |
| --- | --- | --- |
| 沙漏 | 首字延迟（TTFT） | `1.4s` |
| 闪电 | 输出速度 | `86 tok/s` |
| `5h` | 5 小时额度：用量细条、百分比 · 重置时刻 | `23% · 20:30` |
| `7d` | 每周额度：用量细条、百分比 · 重置时刻 · 相对匀速进度 | `41% · Thu 18:00 · ↓5%` |

额度过了重置时间、还没收到新读数时，显示灰色的 `0%`。

颜色随数值变化：上下文超过 75%、额度超过 70% 变黄，超过 90% 变红；缓存只剩最后一分钟时倒计时变黄并按秒走，过期后显示红色的 `expired`，后面跟着下一次请求要重新写入缓存的 token 数（如 `expired · 84k`），提醒你下一条消息会贵一些。

git 段只在会话目录是 git 仓库时出现，空闲时每 30 秒刷新一次；5h 和 7d 额度只有订阅账号才有。

## 安装

需要支持 mod 的 Claude Code（开发时用的是 2.1.352）。状态条只画在桌面端，终端里不显示。

在桌面端：点输入框旁边的 **+**，选 **Plugins**，用 **Add marketplace** 添加 `BlueOcean223/cc-statusline`，再在 **Add plugin** 里安装 `cc-statusline`。

在终端会话的输入框里：

```
/plugin install cc-statusline --marketplace BlueOcean223/cc-statusline
```

或者在 shell 里：

```bash
claude plugin install cc-statusline --marketplace BlueOcean223/cc-statusline
```

终端会先问 `Add marketplace?`，回答 `y`，然后选择安装范围（默认的 user 范围即可）。装在 user 范围后，桌面端新开的会话也会加载它。

## 各项指标怎么算

- **费用**：客户端按标价估算，不是账单。订阅内的用量不按美元计费。
- **首字延迟**：请求发出到收到第一个内容块（文本、思考或工具调用）的时间，包含网络和排队。
- **输出速度**：`output_tokens`（含思考）除以第一个内容块到响应结束的时间。
- **缓存命中率**：最近一次请求里，缓存读取的 token 占全部输入 token 的比例。
- **缓存过期**：用 Claude Code 给出的过期时刻和 TTL（`$.session.usage()` 的 `promptCache`）。旧版 Claude Code 没有这项数据，就按最近一次读写缓存的请求发出时间加 TTL 推算：那次请求写了 5 分钟缓存就按 5 分钟算，只写了 1 小时缓存就按 1 小时算，只读不写则沿用上一次的 TTL。模型运行时缓存一直在续期，显示 TTL 本身（`5m` 或 `1h`）。
- **相对匀速进度**：每周额度已用的比例减去这一周已经过去的比例。`↑` 表示比匀速用得快，`↓` 表示用得慢。

首字延迟、输出速度和缓存只统计主对话的请求，不含子 agent；费用和上下文用的是 Claude Code 自己统计的会话总数。

## 开发

```
.claude-plugin/
  plugin.json        mod 的名称、版本、描述
  marketplace.json   让仓库可以直接作为插件市场安装
hooks/
  hooks.json         指向 register.tsx
  register.tsx       采集数据并组装两行状态条
  svg.ts             把一行画成 SVG：图标、圆环、细条、配色
  statusline.test.tsx  主流程测试
  regression.test.tsx  回归用例
types/index.d.ts     状态数据的类型
```

本地调试时，把仓库目录写进 `~/.claude/settings.json` 的 `env`：`CLAUDE_CODE_PLUGIN_DIRS` 设为仓库的绝对路径，桌面端还要加 `CLAUDE_CODE_PLUGIN_DIR_WATCH=1`，保存文件后会自动重载。

检查：

```bash
claude plugin validate .
claude plugin test .
```

类型检查用的 `tsconfig.json` 继承自 `.claude-plugin/types/tsconfig.json`，这个目录不进仓库，要等 Claude Code 从本地目录加载过一次 mod 才会生成。刚克隆下来时，先按上面的方式加载一次，再运行：

```bash
npx -p typescript tsc -p .
```

每行整体画成一张 SVG，因为 mod 拿不到桌面端当前的深浅主题，SVG 里用 `prefers-color-scheme` 切换两套颜色。SVG 不开可交互模式：那个模式用 iframe 绘制，内容一变就整体重载，会闪。

## 许可证

[MIT](LICENSE)
