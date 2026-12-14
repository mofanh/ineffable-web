# 签名插件包的 Web 接口

## 安装与管理

内置与扩展共用账号目录、列表行和独立详情页。Gateway 在安装记录上标记 `builtin`，Web 仅为这些宿主记录装配对应的原生设置，不下载包内脚本。内置项不显示卸载、替换、回滚或撤销。机器目录、线上空间的开关只保存文件浏览器的个人显示偏好。来源筛选和内置筛选均可找到这两项。

平台管理员从「添加插件」或「官方插件」进入官方目录，可搜索名称、标识、权限与操作。点击条目查看发布者、版本、摘要、权限和依赖。以 QQ 为例，第一次安装时确认框会同时列出消息机器人及其权限。确认后批准所列版本供本部署用户安装，并为当前账号安装和启用。进入 QQ 详情，点击「管理机器人」配置连接。已启用且发布者一致的依赖会复用，已停用的依赖须先从详情手动启用。更高版本在官方目录显示「升级」。

Web 只在管理员打开官方目录或相应详情时，通过 Gateway 的 `GET /gateway/v1/plugins/packages/official` 读取目录。GitHub 暂不可用时，页面标明随 Gateway 分发的官方版本，点击「重试」可重新获取在线目录。管理员在官方目录按「已安装」或「未安装」筛选。普通账号继续从「可安装」筛选已批准版本。

官方目录以 Gateway 的 `runtime_supported` 判断插件能否在服务端运行，浏览器所在系统不影响结果。值为 `false` 时仍可查看详情，安装和升级按钮停用。管理员可按 `runtime_issue` 检查 Gateway 主机，修复后刷新官方目录。

- `unsupported_platform` 需要将 Gateway 部署在 macOS 或 Linux 上。
- `missing_node` 请安装 Node.js 24，或将 Gateway 的环境变量 `INEFFABLE_PLUGIN_NODE` 设为该版本 `node` 可执行文件的绝对路径，再重启 Gateway。
- `missing_isolator` 请检查 Gateway 能否执行隔离工具。macOS 使用 `sandbox-exec`，Linux 使用 `bubblewrap` 和 `prlimit`。

缺失或未知的原因会显示通用检查提示。`runtime_supported=true` 时 `runtime_issue` 为 `null`，安装和升级仍须通过版本、权限与依赖检查。

官方目录的 `max_install` 限制一次安装的插件总数，包含目标插件和去重后的全部缺失依赖。超限时请先单独安装部分依赖。已安装同一版本且开关开启时，若 Gateway 返回 `active=false`，页面显示“服务暂停”。打开官方详情可直接查看已暂停的依赖并核对开关。

确认官方安装复用 `POST /gateway/v1/plugins/packages/change` 和操作回执。`action` 为 `install`，目标使用顶层 `id`、`digest` 和当前安装的 `revision`（未安装时为空）。`official.registry_digest` 固定已预览的目录，`official.dependencies` 列出缺失依赖的 `id` 和 `digest`。浏览器不提交插件包、下载地址或信任密钥。Gateway 重新校验权限、目录和依赖，统一提交。遇到目录变更时关闭确认框并刷新后重新核对。

需要导入本地包时，管理员从「添加插件」旁边的安装选项选择「上传签名插件包」。文件为不超过 512 KiB 的 JSON，含 `payload` 原文和 `signature`。ZIP 需先解压，`publisher.json` 仅提供发布者信息。Gateway 在预检时核验签名、发布者、版本与依赖，页面显示原文件名、内容摘要、权限差异和版本变化。确认时重新提交同一包、预期摘要和当前账号的安装修订。

批准一个版本后，其他账号从目录选择精确版本并自行确认。开关、配置、升级、回滚和卸载作用于个人账号。升级时清空包私有配置，回滚恢复上一版本及其配置快照。工作台视图由宿主保留每页条数和启停状态。管理员撤回批准会影响本部署所有账号，该版本无法重新批准。

服务端生效和本页加载分别展示。详情地址为 `/plugins?plugin=package%3A<id>`，独立页面地址为 `/plugins?page=<id>`。模块失败可在本页重新加载。跨标签页只广播变更提示，每个页面从 Gateway 重读自己的目录。重新聚焦、恢复可见及网络重连也触发核对，可见页每 15 秒核对一次。

变更与业务操作使用独立的 UUID。回执未确认时通过「核对回执」只读查询原操作。查不到回执时先核对服务端和实际结果，再按需解除等待。此操作仅恢复当前页面的提交能力，保留上次未确认的操作号以供继续查询。请勿重复执行已完成的操作。

## 签名清单 v2 的服务操作

安装「文件统计」，再安装「空文件检查」。预检和详情显示使用与提供的服务、访问的数据、依赖的插件、其他受影响的插件和操作入口。详情中点击依赖名称可以检查其版本与开关。停用提供者前，确认框列出当前账号中可能同时暂停的插件。

打开任一插件页面，先选线上空间，再点击子目录进入，或直接使用根目录。目录选择只属于当前页面，不影响会话或文件栏。点击操作按钮后可看文件数、总字节数和空文件数，或核对空文件检查结果。刷新后在「最近操作」中按操作编号核对。服务或权限变化后，回执可能只保留操作状态。恢复依赖后重新选目录执行，旧请求不会切换到新服务。

清单的 `operations` 是服务操作的唯一声明。含 `page` 的 `DirectoryRef` 操作由宿主渲染选择器，按 `FileCounts` 或 `EmptyFileCheck` 渲染结果。请求发往同一包的 `/invoke`，携带账号安装修订 `revision`、服务绑定 `binding`、完整操作名 `action`、独立幂等号 `operation_id` 和 `input.directory` 中的 `workspace_id` 与 `path`。根目录的路径为空字符串。目录引用和服务结果仅供宿主使用，Web 脚本收不到这些数据，也不能直接提交服务的内部处理函数。

含 `tool` 的服务发生变化时，会话会通过 Gateway 的能力目录重查当前可用工具。页面上的声明只说明插件请求的入口。模型、会话和工作区范围内的可用性由每次请求的服务端策略确定。

在会话展开已完成的工具调用，点击「核对回执」，再展开「调用明细」即可核对当前有权查看的提供者、版本、操作与耗时。只有工具结算中的 `tool_operation.execution_identity` 以 `package-receipt:` 指向有效操作号时才显示该入口。界面只查询 `GET /gateway/v1/plugins/packages/receipts/{operation_id}`，不会重复执行操作或从历史正文提取明细。即使回执已不在最近十条中，仍可按号核对。聚焦、重新联网、宿主定期核对和手动刷新都会重新检查可见范围。

## Web 模块 v1

包内的 `web` 字段是一个同步 JavaScript 函数表达式。文件不导出浏览器模块，不依赖其他脚本。每次执行仅收到当前语言 `locale`、非敏感的账号配置 `config` 和本次已确认的业务结果 `result`。首次渲染时结果为 `null`。配置为 JSON 对象，序列化后最多 8 KiB。

```js
({ locale, config, result }) => {
  const en = locale.startsWith("en")
  const title = config.title || (en ? "File report" : "文件统计")
  const count = result ? String(result.files) : ""
  return {
    api_version: 1,
    title,
    body: count,
    panel: title,
    notification: count,
    submit: { action: "report", label: en ? "Count files" : "统计文件", input: "files" },
  }
}
```

Web 视图协议在 v1 和 v2 签名包中均保持版本 1。宿主从该视图接收文本及受约束的单一本地操作。标题和按钮最多 100 个字符。正文最多显示 8192 个字符，完整原始结果可在页面和回执中核对。可选的面板和通知文本最多 256 个字符。页面仅在用户点击提交后调用清单中已声明且获准的动作。

| 清单位置 | 使用的返回字段 |
| --- | --- |
| `detail` | 插件详情显示 `body` |
| `sidebar` | 用 `title` 显示入口，宿主决定页面地址 |
| `page` | 显示 `title`、`body` 和可选的 `submit` 表单 |
| `panel` | 会话面板显示 `panel` 或标题 |
| `activity` | 视图包为会话面板的三个分组提供分页设置 |
| `notification` | 成功操作返回后显示非空 `notification` |

`submit.input` 可选 `none`、`text` 或 `files`，分别提交 `{}`、`{text}` 或 `{files:[{name,size}]}`。`files` 需要 `files.metadata` 权限，最多选择 500 个文件，文件名最多 255 字节。浏览器只读取名称和大小，文件内容留在本机。普通计算需要 `compute` 权限。

只有已批准、已启用且服务端当前有效的安装可以加载模块。宿主核对修订和摘要，在唯一来源的沙箱 iframe 中启动一次性 Worker，禁止网络连接。代码经消息通道传入，独立 Worker 仅返回序列化的视图，宿主重建 React 界面。启动或执行超过 3 秒时撤销执行环境。宿主不接受脚本、HTML、样式或导航地址。普通工作台 JSON、会话事件和工具输出不进入该执行入口。

## 机器人

`channels.manage` 提供渠道概览，`channels.adapter` 提供按适配器筛选的连接入口。适配器可声明 `connection: {fields: ["encrypt_key", "verification_token"]}`，宿主渲染额外的密码字段。平台凭据和绑定码只在可信连接页面处理。浏览器不向插件模块传递令牌、连接密钥或绑定码。

打开「设置」的「机器人」，或从已启用的「消息机器人」（`ineffable.im`）进入侧栏「机器人」。已安装插件详情中的「管理机器人」也进入 `/channels`，平台详情会预选对应平台。每个账号管理自己的机器人。只有已启用、获批准且模块加载成功的插件才能提供相应入口。管理已有连接还要核对服务端生效状态、协议类型和安装修订。插件停用后仍可查看会话、解绑或删除。

1. 点「添加机器人」，选择 QQ、飞书或 OneBot。缺少插件时点「查看并安装」，先核对版本和权限。管理员从官方目录安装平台时一并确认缺失的 IM 依赖。普通用户分别安装获批准的 IM 和平台版本，缺少批准时联系管理员。安装成功后返回所选平台继续。
2. 填写名称，选择模型、工作区、沙箱和能力。运行配置使用已有选择器，保存时由 Gateway 重新校验。
3. QQ 和飞书可用本人账号扫码创建，二维码在浏览器本地生成。扫码仅用长连接，平台返回本人身份时自动绑定并允许本人私聊。用已有应用时输入 AppID 和 AppSecret，默认长连接，也可以选 Webhook。OneBot 见下文。
4. 保存后核对平台检查结果并处理缺项。未绑定时点「绑定本人」，按提示用本人账号私聊发送 `/bind` 命令。核对身份、允许的聊天和运行配置，确认后启用。在本人私聊发送 `/help`，核对最新一条帮助命令的收件和对应投递回执。平台确认投递后还应查看实际收到的消息，再发送普通消息核对智能体回复。

可从列表的「检查配置与试聊」重新打开最后一步。刷新只从已保存的连接和详情恢复检查状态。扫码任务、密钥、绑定码与一次性令牌不写入浏览器存储。关闭扫码会停止轮询并请求取消，若结果不明，请先刷新列表核对，避免重复创建。

只管理有插件修订的连接。旧版 QQ 和 OneBot 连接已在 Gateway 升级时删除，历史会话保留。安装插件后请重新创建并绑定。已有插件连接无需重建。

- 长连接由 Gateway 接收事件，无需公网回调。生成绑定码后暂时监听本人绑定消息，启用后保持连接。停用与连接离线分别显示。选择 Webhook 时需要公网 HTTPS 地址，飞书还须填写 Encrypt Key 和 Verification Token。将详情中的回调地址填入平台，发送消息后刷新核对回调验证状态。解除绑定会停用连接。
- 在「聊天和投递」查看附件与审批指南。需要 IM 1.1.0 和支持附件的签名平台包。编辑连接可分别订阅自动化、跨会话任务和子智能体的私聊状态，默认关闭。更改连接配置会取消待发消息，移除本人、停用或解绑会清空订阅。
- OneBot v11 使用 Universal 反向 WebSocket。创建或重置时，立即保存仅显示一次的访问令牌，在客户端配置地址与令牌。只有本人可发起任务。先将本人加入私聊名单并启用，私聊绑定后刷新并再次启用。重置会使原令牌失效并停用连接。响应未确认时先刷新核对，刷新不会再次重置，丢失的令牌无法找回。

## 验证

- `npm run check:channels` 包括原连接管理和机器人接入两组浏览器回归。后者用模拟 Gateway 验证官方安装返回、单一侧栏入口、扫码取消与失败重试、长连接、回调凭据、许可撤回、绑定与首聊回执。执行 `npm run build` 后可单独运行 `node scripts/check-bot-onboarding-browser.mjs --production`。真实平台扫码和私聊需在已部署 Gateway 上另验。
- `npm run check:packages` 通过浏览器和模拟 Gateway 验证官方目录按需读取、在线失败与随附版本、平台与运行依赖提示、禁用及刷新恢复、依赖变动、QQ 联合安装与升级、普通账号目录、上传误选提示，以及包预检、失败、回执恢复、版本隔离、文件元数据、双页撤回、账号切换、网络限制和受控渠道表单。先构建再加 `-- --production` 可复验生产静态包。另运行 `npm run check:builtin-plugins` 和 `npm run check:channels` 核对原有入口。主机上的实际插件隔离需分别在 macOS 和 Linux 验证。
- `node scripts/check-package-live.mjs` 用于有管理员与普通测试账号的全新隔离部署。该脚本会撤回一个发布版本并卸载文件统计插件，验证六个内置详情和受保护操作，安装、修改并移除会话活动和 Codex，保留 IM、QQ、飞书、OneBot 安装。通过环境变量提供 `BASE_URL`、`ADMIN_EMAIL`、`ADMIN_PASSWORD`、`MEMBER_EMAIL`、`MEMBER_PASSWORD` 和 `BUNDLE_DIR`。包目录需含 `report.json`、`report-v2.json`、`im.json`、`qq.json`、`feishu.json`、`onebot.json`、`conversation-activity.json`、`subagent-codex.json`。第二版统计结果须带 `version: "2.0.0"`。可选的 `REAL_FILES_DIR` 需指向含 1 至 500 个普通 SQL 文件的目录，脚本会逐个读取核算报告，页面仍只提交元数据。
- `node scripts/check-package-services-live.mjs` 使用独立隔离部署和 `BASE_URL`、`ADMIN_EMAIL`、`ADMIN_PASSWORD`、`USER_EMAIL`、`USER_PASSWORD`、`BUNDLE_DIR` 与 `CHROME_PATH`。将签名的统计和检查包命名为 `report.json` 与 `empty.json`。为两个测试账号提供可用的工具模型配置，并在测试套餐允许 `custom` 模式。脚本创建含归档子目录、空文件和多字节文本的线上对账目录，实测双账号工具选择菜单、跨账号拒绝、丢失响应后原号核对、跨页停用和重新启用。测试会保留隔离账号中的安装、文件和回执供核验。
- `node scripts/check-package-tool-live.mjs` 使用同一测试部署、管理员账号、`PACKAGE_CONVERSATION` 会话 ID 和逗号分隔的 `PACKAGE_RECEIPTS` 操作编号。在已授权的会话完成统计与检查后执行，按原编号逐一核验实际步骤。应在停用或替换提供者之前核对这些记录。
- 真实浏览器脚本检查渠道入口和密码字段。实际平台认证、回调、绑定和消息投递需另外使用获授权的机器人验证。

## 工作台视图

仅在签名包启用、依赖有效且当前修订的 Web 模块已加载时读取 `workbench_views`。需要 `workbench.views` 权限。声明 `activity` 时将分页设置应用到会话面板，多份限制取最小值。其他视图按包 ID 和视图 ID 挂在「更多会话视图」，数据由宿主带上当前会话和安装修订向 Gateway 读取。撤回、停用或版本变化会卸载旧视图。

旧的 JSON 清单可由本人在安装选项中导出，交给可信发布端用 `plugins/sdk/workbench.mjs` 转换，再按正常 SDK 流程审阅和签名。安装目录只接受受信发布者的签名包。
