<div align="center">

<a href="https://www.yuque.com/"><img src="https://avatars.githubusercontent.com/u/34602419?s=200&v=4" width="96" alt="语雀 logo"></a>

<h1>Yuque CLI</h1>

基于[语雀](https://www.yuque.com/)开放 API 的可脚本化命令行工具集 ——<br>搜索、阅读、写作、管理，脚本、流水线与 agent 皆可调用。

[![CI][ci-image]][ci-url] [![npm version][npm-image]][npm-url] [![npm downloads][download-image]][download-url] [![License][license-image]][license-url]

[快速开始](#快速开始) · [命令列表](#命令列表51-个) · [脚本化](#输出与脚本化) · [常见问题](#常见问题) · [English](./README.md)

</div>

完成认证后，知识库触手可及：

```bash
yuque search "灰度发布" --type doc                 # 找回那篇只记得大概的文档
yuque doc get team/handbook onboarding > onboarding.md
yuque doc create team/notes --title "周会纪要" --body-file weekly.md
yuque book list my-team --group --all --json | jq '.[].name'
```

## 快速开始

**第一步：获取 Token** —— 前往[语雀开发者设置](https://www.yuque.com/settings/tokens)创建个人访问令牌。如果使用绑定空间的团队 Token，记下空间地址（例如 `https://your-space.yuque.com`），稍后通过 `--host` 或 `YUQUE_HOST` 传入。

**第二步：安装并登录：**

```bash
npm install -g yuque-open-cli
export YUQUE_TOKEN=YOUR_TOKEN
yuque auth status
```

<details>
<summary><b>免安装运行（npx）</b></summary>

```bash
YUQUE_TOKEN=YOUR_TOKEN npx yuque-open-cli auth status
```

</details>

**第三步：开始探索** —— 先 `yuque book list your-login`，再 `yuque doc list <book>`。

## 配置

| 配置项             | 环境变量 / 命令行参数     | 说明                                                                                         |
| ------------------ | ------------------------- | -------------------------------------------------------------------------------------------- |
| Token **（必填）** | `YUQUE_TOKEN` / `--token` | 语雀个人或团队 API Token（同时兼容读取 `YUQUE_PERSONAL_TOKEN`，可与 @yuque/mcp-server 共用） |
| Host（可选）       | `YUQUE_HOST` / `--host`   | 站点或空间地址，例如 `https://your-space.yuque.com` —— 绑定空间的团队 Token 和私有化部署必填 |
| 超时（可选）       | `YUQUE_TIMEOUT_MS` / `--timeout` | API 请求超时毫秒数，默认 `30000`                                                     |

命令行参数优先于环境变量，随手 `--token` 覆盖一次总是生效。站点地址会自动规范化（自动补 `/api/v2`）；不设置时默认 `https://www.yuque.com`。

## 命令列表（51 个）

除 `tool`、`catalog *` 和 `web *` 外，每条命令都对应[语雀 OpenAPI](https://www.yuque.com/yuque/developer/api) —— 映射关系由契约测试锁定在内置规格文件上。

| 分类       | 命令                                 | 说明                                                               |
| ---------- | ------------------------------------ | ------------------------------------------------------------------ |
| **认证**   | `ping`                               | 验证与语雀 API 的连通性                                            |
|            | `auth status`                        | 查看当前登录身份                                                   |
| **用户**   | `user info`                          | 查看当前 Token 对应的用户                                          |
|            | `user groups <user>`                 | 列出用户加入的团队                                                 |
| **搜索**   | `search <query>`                     | 搜索文档或知识库，支持分页                                         |
| **知识库** | `book list <login>`                  | 列出用户或团队（`--group`）的知识库                                |
|            | `book get <book>`                    | 按 id 或 `owner/slug` 查看知识库                                   |
|            | `book create <login>`                | 创建知识库                                                         |
|            | `book update <book>`                 | 更新名称、路径、简介、可见性或目录                                 |
|            | `book delete <book>`                 | 删除知识库 —— 需要确认                                             |
| **文档**   | `doc list <book>`                    | 列出知识库中的文档，`--all` 拉取全量                               |
|            | `doc get <book> <doc>`               | 输出文档 markdown 正文；也接受全局 `<doc-id>`，`--meta` 查看元信息 |
|            | `doc create <book>`                  | 从 `--body` 或 `--body-file` 创建文档                              |
|            | `doc update <book> <doc>`            | 更新文档正文或元信息                                               |
|            | `doc delete <book> <doc>`            | 删除文档 —— 需要确认                                               |
|            | `doc versions <doc-id>`              | 列出文档的版本历史                                                 |
|            | `doc version <version-id>`           | 查看某个版本的内容                                                 |
| **小记**   | `note list`                          | 列出小记，支持 `--all` 拉取全量                                    |
|            | `note get <id>`                      | 查看小记完整内容                                                   |
|            | `note create`                        | 从 `--body` 或 `--body-file` 创建小记                              |
|            | `note update <id>`                   | 更新小记源文本、HTML、摘要与状态                                   |
| **画板**   | `resource get <src>`                 | 读取文档中的结构化画板                                             |
|            | `resource create`                    | 创建思维导图、流程图或架构图                                       |
|            | `resource update <src>`              | 使用文本或 JSON DSL 更新画板                                       |
| **目录**   | `toc get <book>`                     | 以树形输出知识库目录                                               |
|            | `toc update <book>`                  | 追加、头插、编辑或删除目录节点                                     |
| **跨库目录** | `catalog list <book-id>`           | 借用 ego-browser 网页登录读取目录节点（uuid、层级、父节点）        |
|            | `catalog move <book-id> <node-uuid>` | 移动单篇文档（支持跨库、分组、`--mode child` / `sibling`）         |
|            | `catalog copy <book-id> <node-uuid>` | 复制文档（支持同库、跨库、子文档）                                 |
|            | `catalog rename <book-id> <node-uuid> <title>` | 重命名目录节点或文档标题                                 |
|            | `catalog remove <book-id> <node-uuid>` | 移出目录（保留在「全部文档」，不删文档）                         |
|            | `catalog pin <book-id> [doc-ids...]` | 替换知识库置顶文档列表（或 `--clear` 清空）                        |
|            | `catalog public <doc-id> <level>`    | 修改文档或数据表公开状态（`0` 私密，`1` 公开），不影响正文         |
|            | `catalog trash <book-id> <node-uuid>` | 移入回收站（非彻底删除，须传 `--yes`）                            |
|            | `catalog recycles <book-id>`         | 查看知识库回收站列表                                               |
|            | `catalog restore <book-id> <recycle-id>` | 从回收站恢复文档到目录                                         |
|            | `catalog export <book-path> <doc-slug>` | 经网页导出路由保存 Markdown                                     |
|            | `catalog batch-move <manifest>`      | 按 JSON 清单批量移动，支持预演、逐条记录、中断续跑和失败停止       |
| **网页登录** | `web status`                       | 检查 ego lite 中的语雀网页登录状态（精简身份输出）                 |
|            | `web login`                          | 未登录时保存微信扫码登录二维码（须显式传 `--agree-terms`）         |
|            | `web stacks`                         | 只读查看个人知识库分组                                             |
|            | `web stack-move <book-id> <target-stack-id>` | 移动知识库到分组或在分组内调整顺序（保持其他库相对顺序）  |
|            | `web book-common <book-id>`          | 将知识库设为常用或移出常用（`--remove`）                           |
| **团队**   | `group members <login>`              | 列出团队成员                                                       |
|            | `group member set <login> <user>`    | 添加成员或调整角色                                                 |
|            | `group member remove <login> <user>` | 移除成员 —— 需要确认                                               |
| **统计**   | `stats group <login>`                | 团队维度统计                                                       |
|            | `stats members <login>`              | 成员维度统计                                                       |
|            | `stats books <login>`                | 知识库维度统计                                                     |
|            | `stats docs <login>`                 | 文档维度统计                                                       |
| **工具**   | `tool [name] [args]`                 | 直接调用 yuque-mcp 的工具，无需启动 MCP 服务                       |

知识库参数在所有命令中都同时接受数字 id 和 `owner/slug` 路径。对于数据表文档，`doc get` 接受 `--page` 和 `--page-size` 对正文进行分页。各命令的完整参数见 `yuque <命令> --help`。

## 调用 yuque-mcp 工具

`yuque tool` 在 CLI 内直接运行 [yuque-mcp](https://github.com/yuque/yuque-mcp-server) 的工具，用来补上面命令没有覆盖的能力：YMD 富文本读写、按小节编辑、只凭 id 归档小记、新建文档并自动加入目录。

```bash
yuque tool                                  # 列出工具
yuque tool update-doc --schema              # 查看某个工具的参数
yuque tool get-doc '{"repo_id":"team/handbook","doc_id":"onboarding"}'
yuque tool update-doc '{"repo_id":"team/handbook","doc_id":123}' --body-file draft.md
```

参数也可以用 `--args-file <path>` 从文件读取；两个文件参数都支持用 `-` 读标准输入。结果始终以 JSON 输出到标准输出。工具不会要求确认，请求也不会自动重试。

[skills/](./skills) 里有 6 个基于这些工具的 Agent Skill，改自 官方[语雀 AI 生态](https://yuque.github.io/yuque-ecosystem/)的 Skill，调用方式由 MCP 换成了 CLI。

## 网页登录目录命令

官方 Open API 不覆盖跨库移动、复制、置顶、回收站恢复、知识库分组查看和网页登录状态检查。`yuque catalog` 与 `yuque web` 通过本机 `ego-browser` 直接借用 ego lite 里已有的语雀网页登录，不需要 API Token，也不会导出、保存或打印 cookie。完整网页操作盘点见 [docs/web-operations.md](./docs/web-operations.md)，Agent 选用指引见 [skills/yuque-web/SKILL.md](./skills/yuque-web/SKILL.md)。

```bash
yuque web status
yuque web login --qr login-qr.png --agree-terms
yuque web stacks
yuque web stack-move 87149374 41161165
yuque web stack-move 87149374 39229542 --before 87149375
yuque web book-common 87149374
yuque web book-common 87149374 --remove
yuque catalog list 87149257
yuque catalog move 58402406 ZEkZnErf8R1FsAse --target-book 56684116 --target-uuid <uuid> --mode sibling --with-children
yuque catalog copy 87149374 8UcLQjOb3n_9B2Lf --target-book 87149375
yuque catalog rename 87149374 k8jOydryZ2T-VxU1 "新标题" --doc-id 297112717
yuque catalog remove 87149374 P0gaTkbNyk60j9xR
yuque catalog pin 87149374 297112725
yuque catalog public 297115861 1
yuque catalog export david_li/cli-test-book-1 bysw7wup7nsc8iep --out doc.md
yuque catalog trash 87149374 0oNS3Be8QyM9BBte --yes
yuque catalog recycles 87149374
yuque catalog restore 87149374 105045806 --mode child
yuque catalog batch-move plan.json --dry-run
yuque catalog batch-move plan.json --results plan.results.jsonl --delay 500
```

移动与复制中，`--mode child` 对应 `prependChild`（子级），`--mode sibling` 对应 `moveAfter`（同级）。默认输出精简的一两行或小表格，需要完整数据再加 `--json`。

清单文件为 JSON 数组，每项必填 `book_id`、`node_uuid`，可选 `id`、`target_book_id`（默认同源库 `book_id`）、`target_uuid`（默认 `null`，即目标库根目录）、`mode`（`child` 或 `sibling`）、`action`（覆盖 `mode`）、`with_children`（默认 `false`）、`insert_to_catalog`（默认 `true`）。

- `--dry-run` 只校验清单并汇报待执行与已跳过数量，不打开浏览器也不写结果文件。
- 每条执行结果即时追加写入 `<manifest>.results.jsonl`（可用 `--results` 指定）。重跑时会跳过已完成项（`status: "ok"`），从中断处继续。
- 遇到失败、限流（`429`，退出码 `5`）或未登录 / 需要验证（退出码 `3`）时立即停止，并汇报停在哪一条及成功/跳过/失败数量，方便排查后续跑。
- 彻底删除、清空回收站、删除知识库均不封装。

## 输出与脚本化

默认输出人类可读的表格与详情；任何命令加 `--json` 即输出完整 API 数据：

```bash
yuque doc list team/handbook --all --json | jq -r '.[].slug'
```

退出码保持稳定，脚本可以放心分支：

| 退出码 | 含义           |
| ------ | -------------- |
| `0`    | 成功           |
| `1`    | API 或未知错误 |
| `2`    | 用法错误       |
| `3`    | 认证错误       |
| `4`    | 资源不存在     |
| `5`    | 触发限流       |

管道输出时自动关闭颜色，也可用 `NO_COLOR=1` 强制关闭。限流与瞬时错误会自动退避重试后再失败。

## 写入权限

`create`、`update`、`delete` 命令会修改知识库中的真实内容，CLI 的能力边界就是你 Token 的能力边界。破坏性命令在终端交互时会要求确认，在脚本中必须显式传 `--yes`。请妥善保管 Token；只在单一空间内工作时，建议使用绑定空间的团队 Token（配合 `YUQUE_HOST`）。

## 常见问题

| 错误                                                  | 解决方案                                                                                  |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `A Yuque API token is required`                       | 设置 `YUQUE_TOKEN=YOUR_TOKEN` 或传入 `--token=YOUR_TOKEN`                                 |
| `token invalid or expired`（退出码 `3`）              | [重新生成 Token](https://www.yuque.com/settings/tokens)，或检查 `YUQUE_TOKEN` / `--token` |
| `rate limited by the Yuque API`（退出码 `5`）         | CLI 会自动重试；`--all` 循环请放慢节奏                                                    |
| `the requested resource does not exist`（退出码 `4`） | 检查知识库 id / `owner/slug` 路径以及文档 slug 是否正确                                   |
| 找不到 `npm` 命令                                     | 安装 [Node.js](https://nodejs.org/) v20 或更高版本                                        |

## 参与开发

```bash
git clone https://github.com/yuque/yuque-open-cli.git
cd yuque-open-cli
npm install
npm test              # 单元测试
npm run build         # 编译 TypeScript
npm run test:e2e      # 先构建，再让产物对着 mock 语雀 API 跑功能测试
npm run dev -- --help # 从源码运行
```

命令面由 [tests/spec-coverage.test.ts](./tests/spec-coverage.test.ts) 锁定在 [spec/yuque-openapi.yaml](./spec/yuque-openapi.yaml) 上；`npm run check` 是合并门槛（依次运行 lint、格式检查、类型检查、带覆盖率门槛的单元测试、一次构建、dist 冒烟测试和功能 e2e）。

## 相关链接

- [语雀 API 文档](https://www.yuque.com/yuque/developer/api)
- [yuque-mcp-server](https://github.com/yuque/yuque-mcp-server) —— 通过 MCP 让 AI 助手使用同一个知识库
- [语雀 AI 生态](https://yuque.github.io/yuque-ecosystem/)

## 开源协议

[MIT](./LICENSE)

[ci-image]: https://img.shields.io/github/actions/workflow/status/yuque/yuque-open-cli/ci.yml?style=flat-square&label=CI
[ci-url]: https://github.com/yuque/yuque-open-cli/actions/workflows/ci.yml
[npm-image]: https://img.shields.io/npm/v/yuque-open-cli?style=flat-square
[npm-url]: https://www.npmjs.com/package/yuque-open-cli
[download-image]: https://img.shields.io/npm/dm/yuque-open-cli?style=flat-square
[download-url]: https://www.npmjs.com/package/yuque-open-cli
[license-image]: https://img.shields.io/github/license/yuque/yuque-open-cli?style=flat-square
[license-url]: ./LICENSE
