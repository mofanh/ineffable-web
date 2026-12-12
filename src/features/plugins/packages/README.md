# 签名插件包的 Web 接口

## 安装与管理

管理员在插件页打开「添加插件」旁的安装选项，选择「上传签名插件包」。文件为不超过 512 KiB 的 JSON，含 `payload` 原文和 `signature`。Gateway 在预检时核验签名、发布者、版本与依赖，页面显示原文件名、内容摘要、权限差异和版本变化。确认时重新提交同一包、预期摘要和当前账号的安装修订。

批准一个版本后，其他账号从目录选择精确版本并自行确认。开关、配置、升级、回滚和卸载作用于个人账号。升级从空配置开始，回滚恢复上一版本及其配置快照。管理员撤回批准会影响本部署所有账号，该版本无法重新批准。

服务端生效和本页加载分别展示。详情地址为 `/plugins?plugin=package%3A<id>`，独立页面地址为 `/plugins?page=<id>`。模块失败可在本页重新加载。跨标签页只广播变更提示，每个页面从 Gateway 重读自己的目录。重新聚焦、恢复可见及网络重连也触发核对，可见页每 15 秒核对一次。

变更与业务操作使用独立的 UUID。回执未确认时通过「核对回执」只读查询原操作。查不到回执时先核对服务端和实际结果，再按需解除等待。此操作仅恢复当前页面的提交能力，保留上次未确认的操作号以供继续查询。请勿重复执行已完成的操作。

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

宿主只接收文本及受约束的单一操作。标题和按钮最多 100 个字符。正文最多显示 8192 个字符，完整原始结果可在页面和回执中核对。可选的面板和通知文本最多 256 个字符。页面仅在用户点击提交后调用清单中已声明且获准的动作。

| 清单位置 | 使用的返回字段 |
| --- | --- |
| `detail` | 插件详情显示 `body` |
| `sidebar` | 用 `title` 显示入口，宿主决定页面地址 |
| `page` | 显示 `title`、`body` 和可选的 `submit` 表单 |
| `panel` | 会话面板显示 `panel` 或标题 |
| `notification` | 成功操作返回后显示非空 `notification` |

`submit.input` 可选 `none`、`text` 或 `files`，分别提交 `{}`、`{text}` 或 `{files:[{name,size}]}`。`files` 需要 `files.metadata` 权限，最多选择 500 个文件，文件名最多 255 字节。浏览器只读取名称和大小，文件内容留在本机。普通计算需要 `compute` 权限。

只有已批准、已启用且服务端当前有效的安装可以加载模块。宿主核对修订和摘要，在唯一来源的沙箱 iframe 中启动一次性 Worker，禁止网络连接。代码经消息通道传入，独立 Worker 仅返回序列化的视图，宿主重建 React 界面。启动或执行超过 3 秒时撤销执行环境。宿主不接受脚本、HTML、样式或导航地址。普通工作台 JSON、会话事件和工具输出不进入该执行入口。

## 消息渠道

`channels.manage` 提供渠道概览，`channels.adapter` 提供按适配器筛选的连接入口。适配器可声明 `connection: {fields: ["encrypt_key", "verification_token"]}`，宿主渲染额外的密码字段。平台凭据和绑定码只在可信连接页面处理。浏览器不向插件模块传递令牌、连接密钥或绑定码。

先安装并启用「消息机器人」（`ineffable.im`）和平台插件。进入该插件的「管理机器人」，或在消息渠道页选择已启用的平台。添加连接时填写平台配置、模型和运行环境。只有当前账号已启用、获批准且成功加载的适配器可以新建连接。管理已有连接还须核对服务端生效状态、协议类型和安装修订。插件停用后可以查看会话、解绑或删除，恢复插件后须核对连接状态。

安装「QQ 机器人」（`ineffable.qq`）或 OneBot（`ineffable.onebot`）时，Gateway 自动迁移本账号对应的旧连接，保留会话和原地址。迁移前的连接只显示安装指引。迁移完成后连接处于停用状态，无需重新创建。

- QQ 和飞书使用公网 HTTPS 回调。迁移的 QQ 连接须重新验证回调。向机器人发送测试消息，刷新确认回调状态。尚未绑定时，点「绑定本人」，用本人的平台账号私聊机器人发送显示的命令。核对身份和聊天授权后启用。解除绑定会停用连接。
- OneBot v11 使用 Universal 反向 WebSocket。创建或重置时，立即保存仅显示一次的访问令牌，在客户端配置地址与令牌。迁移后核对令牌和聊天授权，再启用连接并让客户端重连。重置会使原令牌失效并停用连接。响应未确认时先刷新核对，刷新不会再次重置，丢失的令牌无法找回。

## 验证

- `npm run check:packages` 通过浏览器和模拟 Gateway 验证包预检、失败、回执恢复、版本隔离、文件元数据、双页撤回、账号切换、网络限制和受控渠道表单。先构建再加 `-- --production` 可复验生产静态包。另运行 `npm run check:builtin-plugins` 和 `npm run check:channels` 核对原有入口。
- `node scripts/check-package-live.mjs` 用于有管理员与普通测试账号的全新隔离部署。该脚本会撤回一个发布版本并卸载文件统计插件，保留 IM、QQ、飞书安装。通过环境变量提供 `BASE_URL`、`ADMIN_EMAIL`、`ADMIN_PASSWORD`、`MEMBER_EMAIL`、`MEMBER_PASSWORD` 和 `BUNDLE_DIR`。包目录需含 `report.json`、`report-v2.json`、`im.json`、`qq.json`、`feishu.json`。第二版统计结果须带 `version: "2.0.0"`。可选的 `REAL_FILES_DIR` 需指向含 1 至 500 个普通 SQL 文件的目录，脚本会逐个读取核算报告，页面仍只提交元数据。
- 真实浏览器脚本检查渠道入口和密码字段。实际平台认证、回调、绑定和消息投递需另外使用获授权的机器人验证。
