# 语雀网页整理操作盘点

本文档整理在语雀网页整理知识库与文档时涉及的图形化操作，标明每项操作的接口实测结果、官方 Open API（及现有 CLI）支持情况、本次网页会话命令（`ego-browser`）封装范围与原因。

实测说明：所有写入抓包均在临时私密测试库「CLI 测试库」（id `87149374`）与「CLI 测试库 2」（id `87149375`）内完成；用户原有知识库、分组与常用列表未做写入。

## 一、文档目录右键 / 更多菜单（`...`）

在目录树悬停文档行后点击 `...`，菜单共有 10 项：

| 网页操作 | 抓包接口 | 官方 CLI 状态 | 本次处理 | 说明 |
| --- | --- | --- | --- | --- |
| 重命名 | `PUT /api/catalog_nodes` `{ book_id, format: "list", node_uuid, action: "edit", title, doc_id }` | `doc update` 可改标题（现已自动带上原正文防清空） | 新封装：`yuque catalog rename` | 实测 200；在有正文的测试文档（519 字符）上改名并还原，正文长度保持 519 不变 |
| 编辑文档 | 跳至编辑器页面 | `doc update` / `tool update-doc` 已支持正文修改 | 官方 CLI 已支持 | 无需重复封装网页编辑器 |
| 复制链接 | 前端拼接 `<host>/<login>/<book-slug>/<doc-slug>` | `doc get --meta`、`catalog list --json` 已返回 slug/`url` | 不单独封装 | 纯前端拼接 URL，无服务端请求 |
| 在新标签页打开 | 纯浏览器动作 | — | 不封装 | 无对应接口需求 |
| 移出目录 | `PUT /api/catalog_nodes` `{ book_id, format: "list", node_uuid, action: "remove" }` | `toc update --action removeNode` 仅限 Open API 支持范围 | 新封装：`yuque catalog remove` | 实测 200，文档保留在「全部文档」，不进入回收站 |
| 复制... | `PUT /api/catalog_nodes/copy` `{ book_id, node_uuid, target_uuid, action, target_book_id, with_children, insert_to_catalog: true }` | 不支持 | 新封装：`yuque catalog copy` | 实测 200，支持同库、跨库及是否带子文档 |
| 移动... | `PUT /api/catalog_nodes/move` `{ book_id, node_uuid, target_uuid, action, target_book_id, with_children, insert_to_catalog: true }` | 不支持跨库移动 | 新封装：`yuque catalog move`、`yuque catalog batch-move` | 实测 200，已确认「同级」为 `action: "moveAfter"`，「子级」为 `action: "prependChild"` |
| 导出... | `GET /<login>/<book-slug>/<doc-slug>/markdown?attachment=true&latexcode=false&anchor=false&linebreak=false` | `doc get` 可读 Markdown；PDF/Word/JPG/Lake 依赖浏览器导出弹窗 | 新封装 Markdown 导出：`yuque catalog export` | Markdown 直出接口实测 200（`text/markdown`）；Word/PDF/JPG 走浏览器渲染转换，本次不封装 |
| 置顶文档 / 取消置顶 | `PUT /api/books/<book_id>` `{ pinned_doc_ids: [...] }` | 不支持 | 新封装：`yuque catalog pin` | 实测 200；该接口整体替换 `pinned_doc_ids` 列表，支持 `--clear` 清空 |
| 分享 / 修改公开状态 | `PUT /api/docs/<doc_id>` `{ public: 0 \| 1 }` | `doc update --public` 走 Open API（不适用于数据表/表格/画板） | 新封装：`yuque catalog public` | 私密知识库里的文档/数据表也可以单独设为公开；实测数据表（`laketable`，1455 字符）在 `0 → 1 → 0` 切换后内容完整不变；普通文档在未实名认证账号上点网页「公开」会触发实名认证弹窗（`/api/mine/user_certification`），导致接口虽返回 200 但 `public` 仍为 0，命令会校验返回值为目标值并在不一致时报错退出 |
| 删除（移入回收站） | `PUT /api/catalog_nodes` `{ book_id, format: "list", node_uuid, action: "destroyWithChildren", has_child: false }` | `doc delete` 调用 Open API DELETE | 新封装：`yuque catalog trash` | 实测 200，必须传 `--yes` 确认；仅移入回收站，不封装彻底删除 |

## 二、回收站（`/r/<login>/<book-slug>/trash`）

| 网页操作 | 抓包接口 | 官方 CLI 状态 | 本次处理 | 说明 |
| --- | --- | --- | --- | --- |
| 查看回收站列表 | `GET /api/books/<book_id>/recycles?offset=0&q=&limit=50` | 不支持 | 新封装：`yuque catalog recycles` | 实测 200，默认输出精简表格（回收站 id、文档 id、标题、删除时间） |
| 恢复文档 | `PUT /api/books/<book_id>/recycles/<recycle_id>/restore` `{ target_node_uuid, action, insert_to_catalog: true }` | 不支持 | 新封装：`yuque catalog restore` | 实测 200，注意字段名是 `target_node_uuid`（不是 `target_uuid`） |
| 彻底删除 | 回收站内不可逆操作 | — | 不封装 | 风险过高，明确排除 |
| 清空回收站 | 不可逆操作 | — | 不封装 | 风险过高，明确排除 |

## 三、知识库菜单与列表页（`/dashboard/books`）

知识库内右上角菜单包含：权限、统计、目录管理、更多设置。
知识库列表页卡片 `...` 菜单包含：设为常用、移动到分组、权限、重命名、更多设置、删除。
知识库分组标题 `...` 菜单包含：新建知识库、新建分组。

| 网页操作 | 抓包接口 | 官方 CLI 状态 | 本次处理 | 说明 |
| --- | --- | --- | --- | --- |
| 读取本人知识库列表 | `GET /api/mine/books?type=Book&limit=100` | `book list` 已支持 | 官方 CLI 已支持 | 网页接口含 `stack_id`、`rank` 等网页展示字段 |
| 查看知识库分组 | `GET /api/mine/book_stacks` | 不支持 | 新封装（只读）：`yuque web stacks` | 实测 200，返回各分组 id、名称、排序权重、默认标记与库数量 |
| 新建知识库 | `POST /api/books` | `book create` / `tool create-book` 已支持 | 官方 CLI 已支持 | 本次验证测试库即通过私密创建完成 |
| 知识库重命名 / 改简介与可见性 | `PUT /api/books/<book_id>` `{ name }` | `book update` 已支持 | 官方 CLI 已支持 | 网页接口实测 200 |
| 权限 / 成员管理 | `/r/<login>/<book-slug>/collaborators` | 团队成员管理见 `group member *` | 不封装 | 单库协作者细粒度权限不在目录整理范围内 |
| 知识库统计 | `/r/<login>/<book-slug>/statistics` | 团队统计见 `stats *` | 官方 CLI 已覆盖团队级 | 单库统计为付费会员功能，本次不封装 |
| 设为常用 / 取消常用 | `POST /api/quick_links`（添加）、`DELETE /api/quick_links` `{ target_id, target_type: "Book" }`（移出） | 不支持 | 新封装：`yuque web book-common` | 实测 200，仅对测试库执行并已恢复 |
| 移动到分组 / 分组内排序 | `PUT /api/mine/book_stack/move` `{ sourceStackId, targetStackId, sourceBookIds, targetBookIds }` | 不支持 | 新封装：`yuque web stack-move` | 实测 200；先读当前分组并提交完整数组，仅移动目标库，保持其他库相对顺序不变 |
| 新建 / 改名 / 删除分组 | 分组管理操作 | 不支持 | 不封装 | 明确排除，本次未新建任何分组 |
| 删除知识库 | 不可逆操作 | `book delete` 已存在（需确认） | 网页命令不封装 | 明确要求不封装删除知识库 |

## 四、登录状态与扫码登录

| 网页操作 | 抓包接口 / 页面 | 官方 CLI 状态 | 本次处理 | 说明 |
| --- | --- | --- | --- | --- |
| 检查网页登录状态 | `GET /api/mine` | `auth status` 只检查 Token | 新封装：`yuque web status` | 实测 200，默认只输出用户名、login 与 id，不打印邮箱、手机号或 cookie |
| 微信扫码登录（保存二维码图片） | `/login` 页面 | 不支持 | 新封装：`yuque web login --qr <path> --agree-terms` | 显示/保存二维码前强制要求显式传入 `--agree-terms` 确认服务协议；已登录时直接提示并退出，不退出当前账号；测试仅使用假数据 |
