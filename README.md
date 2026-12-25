# Ineffable Web

## 开发访问

`npm run dev` 和 `npm run build` 启动会话工作台，布局复用 DSH 组件，默认直接连接 Ineffable Gateway。工作台插件由 Gateway 管理清单、修订与权限，Web 从该目录装配原生 React 视图。部署 Workbench Host 时可使用 `npm run build:workbench` 通过原有传输适配访问同一界面。通过局域网 HTTP 地址访问时，若浏览器缺少发送所需的安全上下文功能，点击发送会显示统一 toast，提示使用 HTTPS；本机可通过 localhost 访问。检查失败时保留草稿，不创建会话或进入发送中状态。

当前前端采用会话优先工作台：

- 从 `/chat` 进入工作台。左栏提供新建、搜索和切换会话，以及插件和自动化入口。
- 工作台地址为 `/chat/:conversationId`，草稿为 `/chat/new`。点击会话中的文件、版本或右栏「文件」中的个人空间、团队空间、机器，即可在会话自己的资源标签中打开。浏览器前进、后退和刷新按会话定位。
- 点击自动任务指令卡，在右栏编辑对应规则。切换资源标签或去全局自动化管理页时，草稿留在原会话。两处使用同一编辑器，保存时通过打开规则时的修订号校验并发修改。仅改名称或指令会保留原有触发时间和精度。
- 会话选择只改变查看对象，不隐式停止后台运行；聊天继续复用 Gateway 的唯一 runtime、reducer 和 store。
- 可以直接告诉 Agent「请持续推进这个项目直到交付」，由 Agent 判断是否创建目标。用 `/goal` 加目标内容可以明确启动。点目标卡片中的「计划」查看 Agent 保存的跨轮进度和验收依据。完成后仍可展开核对。要先审阅方案时用 `/plan`。
- 在「插件 → 内置插件 → 长任务」查看用法、新目标默认轮数和待办规则。搜索 `Goal`、`Plan` 都会找到同一入口。详情页 `/plugins?plugin=long-task` 只读，单个目标的暂停、恢复和调整轮数仍在会话目标卡完成。
- 侧栏会话上的子任务计数可查看运行、排队和待处理数量。会话面板中点击子任务标题进入子会话，点击右栏按钮保留父会话。展开原生回报也能在右栏核对原文。直接在子会话新发独立任务时，结果留在该会话。
- 选中一条用户消息、已完成的回答或展开的思考正文，点「引用到输入框」。引用在光标处插入，可展开、整块删除或撤销。Esc 隐藏引用按钮并保留网页选区。草稿、排队预览和历史消息都能查看全文。
- 发送时每行带 Markdown 引用标记，代码缩进保留。引文内的会话链接、技能与 Workspace 路径只作原文展示。需要实际调用或附加文件时，在引文外再次选择。浏览器回归见 `npm run check:native-workbench`。
- 回到草稿后点击重试，Web 先按原会话和输入标识查接纳记录。已接纳时跳过重发，未确认时复用原请求，可保留之后的编辑。明确拒绝后重新发送使用新的输入标识。
- 在 `/plugins` 可按名称、工具或机器搜索，筛选内置、已安装、可安装和文件来源。安装选项可从 GitHub 添加委派插件，或导入、粘贴工作台 JSON 清单。「让 Agent 创建插件」打开当前账号的独立可编辑草稿，发送和安装均需自行确认。
- 管理员可从「添加插件」打开官方目录，或从旁边的安装选项预检并批准签名插件包。运行插件需要在 macOS 或 Linux 的 Gateway 主机上配置 Node.js 24 和进程隔离。其他账号可以安装获批版本，独立启停、配置、升级和回滚。从「管理机器人」扫码或使用应用凭据接入，验证本人身份后即可直接私聊。部署要求和验证见[签名插件包的 Web 接口](src/features/plugins/packages/README.md)。
- 所有插件共用独立详情页。点击图标或名称进入，右侧开关可在列表直接操作。详情地址 `/plugins?plugin=…` 支持刷新、复制和浏览器前进后退。从列表进入后返回会恢复搜索、筛选、滚动位置和键盘焦点。机器插件按安装机器和插件标识定位，链接只选择当前账号目录中的条目。
- 在插件或自动化草稿中，点「新会话」回到原来的普通草稿。在左栏某个目录下新建会话会打开绑定该目录的空白草稿。各草稿的文本、附件、运行选项和发送进度相互独立。
- 工作台清单先由 Gateway 预检，写入时带回内容摘要和已安装版本的修订。委派插件详情分别显示账号开关、机器确认和当前会话目录。检查更新或重装后保留开关，机器确认仍在使用旧版本时可重新尝试更新。
- 选择沙箱后可在运行设置查看委派插件的安装、账号开关和当前工具目录状态。实际执行结果以任务回报为准。
- 回答中的固定版本 Workspace 链接直接进入对应版本。机器文件链接需要先确认本条回答的沙箱和路径，相对路径从该沙箱默认目录读取。缺失环境或路径不明确时不发起读取。运行 `npm run check:subagent-conversations` 验证。
- 浏览器使用 DSH 的布局、侧栏和标签组件。中央「对话」与「轨迹」读取同一次执行，标题栏的会话面板展示环境、子智能体和后台任务。
- 布局与状态边界见 [工作台开发规范](FRONTEND_DEVELOPMENT_GUIDE.md#36-会话优先工作台)。本地串行门禁：`npm run check:conversation-workbench`；mock HTTP 浏览器结果不能替代真实后端/provider 或移动设备验收。

使用测试账号运行 `npm run check:dsh-workbench-live` 时，还可通过 `WORKBENCH_SMOKE_AUTOMATION_PROFILE` 指定测试模型，触发一条临时规则，验证从会话卡片修改时间、回到管理页、拒绝旧修订以及账号隔离。验收结束后该规则自动归档。

## 本地检查与发布

使用 Node 22 安装依赖后运行 `npm run check:frontend-quality`，串行执行原 Frontend Quality 的开发检查、生产构建和浏览器回归。浏览器检查使用本机 Chrome 或 Chromium，也可通过 `CHROME_PATH` 指定可执行文件。

GitHub Actions 负责打包发布。`Release Static Frontend` 生成静态资源压缩包，`Docker Frontend Image` 构建并发布前端镜像到 GHCR。

## 当前生效的数据链路

1. 通过 `POST /gateway/v1/conversations/send` 提交输入并接收发送回执。
2. 通过 `GET /gateway/v1/conversations/subscribe` 订阅该会话的 SSE 事件。
3. 通过 `GET /gateway/v1/conversations/messages` 分页读取会话历史，通过 `GET /gateway/v1/conversations/events` 按游标补拉过程事件。

对话流按顺序展示本轮的上下文注入、工具调用、正文与完成状态。SSE 断开时保留已显示的内容，按会话游标补拉，并从最后接收的位置续接仍在运行的会话。

与 `FRONTEND_DEVELOPMENT_GUIDE.md` 一致，浏览器前端不直接使用 channel 插件进程协议。

## 环境变量

Gateway 基地址支持以下变量（二选一）：

- `VITE_GATEWAY_API_BASE_URL`
- `VITE_API_BASE_URL`

示例：

```bash
VITE_GATEWAY_API_BASE_URL=http://localhost:8080
```

如果不设置，默认同源请求。

## 目录说明（layers）

- 工作台壳层与路由：`src/app/`
- 会话视图、runtime 与投影：`src/features/chat/`
- 工作区树与导航：`src/features/workspace/`

## 已下线能力说明

以下旧能力已从前端移除，不再作为当前运行依赖：

- 旧 world API 平铺接口
- 旧 CLI 直连运行时接口

如后续恢复相关功能，建议按新 feature 单独设计并接入，不回退到旧接口平铺方案。

### Workspace upload proxy

`nginx.conf` allows a 40 MiB request body under `/gateway/`, including multipart
encoding overhead around the backend's 32 MiB file limit. The host reverse proxy
must allow at least this request size too. Rebuild the frontend image after changing
this configuration; editing only a running container is not persistent. Sandbox
`exports/upload` uses Provider credentials and a bound single-use upload grant,
not the user's login token. Preserve request headers through both proxy layers.

## 对话信息展示

模型请求失败时，在原轮次直接显示失败原因和已识别的错误码。匹配同一 run、执行代次和错误码的末次失败请求时，行内 JSON 列出已知的尝试序号、该次耗时和输出量。普通限流、周期用量上限、代理冷却和账户额度不足分别提示。有结构化信息时补充受控原因、用量周期和当时预计的重试时间。实时和历史共用同一绝对时刻，按本地时区展示，不限制再次尝试。自动重试在原轮次的请求折叠栏展示受控原因、HTTP 状态和剩余等待时间。实际重发后倒计时消失，展开可看每次结果。尚无正文时沿用本轮输入，包括目标和子 Agent 回报。刷新和翻页读取该页的重试记录，实时、恢复和统计明细按执行身份合并，重复事件不增加请求次数。达到输出上限时保留已有正文并提示继续，不自动重发。

- 回答底栏保留常用操作和模型名；Sandbox、Agent 版本、能力和耗时等运行信息按需展开，窄屏不依赖横向滚动条。
- 文件产物卡片默认显示文件类型和大小，完整 MIME 与版本在详情中保留。
- 自动任务仅依据 Gateway `input_progress.automation_source` 折叠为名称、摘要与可展开的原始指令；普通用户文本不能通过文字前缀冒充任务来源。实时与历史共用输入进度投影。
- 回答和代码复制共用剪贴板反馈；用户可见标签使用中英文资源，日期遵循应用语言。
- `npm run check:chat-browser` 包含移动端信息栏、自动任务原文、产物详情、复制反馈及语言切换回归。

## 可选前端观测

OpenPanel 浏览器配置见 [.env.example](.env.example)，完整事件口径、隐私边界和测试方式见
[前端观测包](src/lib/telemetry/README.md)。默认关闭；只填公开 client ID，禁止将后端 secret 放进 VITE 变量。

### 对话历史展开

已结束会话首次打开时使用 `view=turns`，按问题向前翻页。整轮展开后读取进度正文与工具索引，正文和自动压缩记录分隔相邻工具组。展开一组才读取这一组的参数和结果。运行中、暂停和等待审批的回放及正式交接继续使用带事件水位的原始页。展开内容只在当前视图内投影，沿用原始消息编号、片段和工具身份，切换会话会取消读取。单次展开读取达到 32 MiB 后，可继续从未读页加载。收起后释放相应明细，访问被拒时清除该会话已展开的过程与明细。

`npm run check:chat-web-runtime` 验证分组、压缩位置与历史交接。`node scripts/check-progressive-history-browser.mjs` 在桌面和手机宽度检查首屏、向前翻页、展开、读取失败重试、刷新与权限撤回。
