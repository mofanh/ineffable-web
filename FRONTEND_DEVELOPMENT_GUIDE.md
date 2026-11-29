# Ineffable Frontend 开发文档（基于 frontend channel）

## 1. 目标与范围

本文件面向 Web 前端开发，说明在对接 Ineffable 网关与 frontend channel 时需要遵循的协议、推荐页面组件、以及交互效果要求。

关键结论：
- 浏览器前端应优先对接 Gateway HTTP + SSE 接口。
- frontend channel 插件是网关内部的消息 broker/runtime，不建议浏览器直接使用其进程协议。
- 前端 UI 建议采用“主流式输出 + 子代理分组输出 + 轮询补偿”的组合方案。

## 2. 后端架构中的协议分层

### 2.1 浏览器直接使用（必须实现）

1. HTTP JSON 请求协议
2. SSE 流式响应协议（text/event-stream）
3. 频道消息轮询协议（channels/poll）

### 2.2 网关内部使用（了解即可）

1. channel process 协议（stdin/stdout JSON frame）
2. frontend runtime 的 BrokerPoll/BrokerPublish 调用

说明：这层是插件进程与网关的内部边界，不是浏览器 API。

### 2.3 认证请求与静默续期

1. 需要登录态的 HTTP JSON、SSE、流式发送和沙箱预览请求必须通过 `requestApi` / `requestApiJson` 发起，不在 feature 或 page 中直接调用 `fetch`。
2. 请求层始终读取认证运行时中的最新 access token；收到 401 或明确的 access token 过期响应时，只触发一次 refresh，并使用新 token 重试原请求一次。
3. 同一标签页的并发续期复用一个 in-flight Promise；支持 Web Locks 的浏览器还会在标签页之间串行化 refresh，避免 refresh token 轮换竞态。
4. `AppSessionProvider` 持久化 access/refresh token 的到期时间，并在 access token 到期前、页面重新可见、窗口重新聚焦或网络恢复时静默续期。
5. refresh 成功必须同时更新 React session 和 localStorage。access token 最后写入 localStorage，作为其他标签页读取完整 token 集合的同步信号。
6. refresh token 明确无效或续期后重试仍然未授权时才清理会话。网络中断、超时或服务端临时错误不得清理本地登录态，应在页面恢复或网络恢复后重试。
7. 认证过期流程不得调用 `window.location.reload()`；页面状态由 session 与路由自然恢复或进入登录页。
8. 流式连接建立时支持静默续期；已经建立的 SSE 连接不因本地 token 到期主动断开，断线重连时使用最新 token 和原有事件游标。

## 3. 前端必须包含的组件与效果

### 3.1 会话绑定区（Session Bind Panel）

组件建议：
1. peer_id 输入框
2. 绑定按钮
3. 当前状态标签（未绑定/等待首条回复/已获得 session_key）

效果要求：
1. 用户输入 peer_id 后，进入绑定状态。
2. 在流式事件中收到 session_key 事件后，自动记录 session_key。
3. 状态栏实时显示当前会话上下文。

### 3.2 输入与发送区（Composer）

组件建议：
1. 多行文本输入框
2. 发送按钮
3. 清空日志按钮

效果要求：
1. 点击发送后调用 /gateway/v1/chat，并在请求体中传 stream=true。
2. 在请求进行期间保持可视化反馈（发送中、失败提示）。
3. 清空日志后不影响会话绑定状态，除非用户切换 peer_id。

### 3.3 主代理输出区（Main Agent Panels）

组件建议：
1. Token 流面板
2. Tool 调用流面板
3. Tool 结果/最终消息面板

效果要求：
1. 按事件类型分流显示：text_delta/reasoning_delta、tool_call*、final/message。
2. 对 delta 类事件进行增量拼接，而不是逐行刷屏。
3. 在流读取结束或收到 message 事件后，关闭对应流片段的增量拼接状态。

### 3.4 子代理输出区（Sub Agent Groups）

组件建议：
1. 按 subagent_id 动态分组容器
2. 每组内三栏日志：Token、Tool、Final

效果要求：
1. 当 metadata.scope=sub 或 metadata.subagent_id 存在时自动归组。
2. 同一 subagent 的流式片段应连续追加。
3. 不同 subagent 互不串流。

### 3.5 轮询补偿机制（Poll Recovery）

组件建议：
1. 页面可见性监听（visibilitychange/focus）
2. 网络恢复监听（online）
3. 轮询状态指示

效果要求：
1. 初次绑定 session_key 后拉取一次 session_key::main 与 session_key::sub。
2. 用户回到页面或网络恢复后再触发一次补偿拉取。
3. 对重复消息做幂等处理（按 event/tool_call_id/time 组合键去重）。

### 3.6 会话优先工作台

`/chat` 恢复当前会话，`/chat/:conversationId` 定位指定会话，`/chat/new` 打开草稿。草稿首次发送成功后用正式会话地址替换当前历史项。

#### 3.6.1 页面信息架构

1. 左栏采用 DSH 层次：固定品牌/折叠与新对话、中部全局入口和 会话列表、固定设置/账号。搜索默认图标，按需在 36px 标题行展开；会话行 32px。Conversation 无 workspace_id，不伪造工作区绑定或过滤。完整文件树不再占左栏。
2. 中央会话承载消息、执行过程与输入框。标题和导航复用唯一会话运行时，标题行高 40px，下方提供对话和轨迹标签。切换标签仍保留对话滚动区的尺寸和草稿，操作菜单关闭后归还键盘焦点。资源专注和全局页面提供返回会话的入口，小屏保留导航抽屉。
3. 文件树、会话附件和结果卡按资源身份打开右栏标签，标签按用户与会话保存。打开、关闭、分屏和切换资源只操作右栏。管理、Automation、账户等 global 路由在中央显示，settings 由 Shell 唯一 overlay 协调。切换会话不隐式停止后台 run。
4. 同一认证 session 内聊天始终在同一位置挂载；文件编辑草稿按会话与文件保存。关闭最后一个未保存的文件标签须确认。

结构：

```
App Shell
|- Navigation
|  |- Brand / Collapse / New Conversation (fixed; action portal from single runtime)
|  |- Global navigation + Conversations (coordinated browser scroll)
|  |- Settings / Account (fixed)
|- Central Conversation (persistent)
|  |- Transcript / Execution / Composer
|- Resource dock (per conversation)
   |- Files: personal space, team spaces, machines / document and version tabs
|- SettingsRoot (one Shell-owned overlay)
```

#### 3.6.2 布局规格

1. 视口高度使用 svh；紧凑布局跟随 visualViewport 高度与偏移，保证软键盘下输入区可见。
2. 左栏默认 280px、拖拽 264–420px、折叠 56px rail；右列初始 45% 视口、最小 300px、最大 70%。保护中央 400px，右列先让步；不足并排时同一资源进入专注面。宽度偏好仅当前登录 session，刷新重置；计算夹取不污染拖拽偏好。
3. 小于 1024px 导航自动 rail，可手动展开；小于 768px 才使用 modal drawer。自动收起只在进入断点/打开新资源时决定默认值，不能在 Shell 或列求解器中以 resourceOpen 永久覆盖显式展开；临时中屏选择不写桌面偏好，关闭资源保留明确导航选择。导航 presentation 与内容几何分开求解；资源因不足并排而专注时可切回同一聊天实例；选择会话时关闭 drawer。跨断点保留最近交互的会话/资源面，确保设置等 portal 不悬在已隐藏的所属面板之外；打开资源时显露对应标签。
4. 视觉参照 DSH 的低噪音会话界面：柔和导航底色、平整主画布、共轴居中的消息/输入卡片、轻边框与有限阴影；保留 Ineffable 品牌和现有组件。第一轮布局作为对照入口，DSH 构建的装配与验证见下节。Workspace 根与会话共享浏览区；向下先移出全局入口再滚列表，向上先列表回顶再露出全局入口，列表保留原生滚动条及键盘滚动。完整文件树在资源根页面内滚动，不与会话竞争左栏空间。
5. 专注、返回会话和收起放在右栏标签条。文件路径和操作在正文上方，拥挤时操作可换行，正文独立滚动。按会话、标签和资源地址记忆阅读位置，关闭页面或刷新前保存最新位置。Markdown 锚点只应用于打开的目标标签一次。登出或拒绝会话先停止相应阅读器写入，再清除位置。侧栏呈现状态与会话可用性独立，继续共用同一套 Agent 运行入口。
   空右栏、加号和新分栏打开「开始」。工作区文件和新建终端从发起操作的「开始」标签打开，复用现有文件来源和终端接口。终端先选在线 Sandbox，收到属于当前会话的回执才打开对应标签。更多工具通往插件页。键盘可使用 `Alt+Meta+P`（macOS）或 `Alt+Ctrl+P` 打开文件入口。
6. 正文默认取中栏宽度的 64%，范围 680–880px。正文两侧可拖动，最小为 640px，最大取 640px 与中栏宽度减去 176px 中的较大值。双击或按 Home 恢复默认。宽度偏好保存在当前浏览器，侧栏开合和窗口变窄时按可用宽度收缩。消息和输入卡扣除同一滚动条及侧边留白，保持同轴，输入卡比正文宽 32px。sticky composer 在原会话滚动 owner 内，不另造跟随状态机。阅读锚点采集与恢复必须对齐同一 key 的语义 entry/node；虚拟测量包装层可包含过程行留白，不能拿包装层顶部替代内容节点顶部或硬减固定像素。
7. 设置桌面最大 800×800、导航 188、圆角 28、四周至少 24；小于 768 全屏/横导航。普通打开不变地址/历史，直链 /settings 协调同一层并以 replace /chat 显式关闭；实际业务导航仍受 dirty guard 约束，只有 location 真正提交才卸掉设置，取消不得丢失 modal 或 exact editor。通用页唯一复用原外观/语言 providers，不复制账户整页到 modal；抽屉先关闭再打开设置，关闭回稳定 Shell 按钮，内层 Select 先消费 Escape。check:settings-overlay 覆盖 EN/ZH、明暗、双断点/短视口、焦点、权限、脏导航与历史；旧 /settings 子路由重定向继续保留原目标。
8. check:workbench-layout 在开发和 --production 下验证单实例、草稿、路由/专注/宽度切换、EN/ZH 与 light/dark；双断点覆盖 767/768/1023/1024。真实后端/provider 和真实移动端软键盘仍需人工验收。

#### 3.6.3 组件职责与状态边界

- AppShell 只拥有路由种类、几何、显示/专注、设置层与导航容器，不持有 run 或会话副本。ChatWorkbench 和 RoutedSurface/Outlet 保持稳定 DOM 兄弟，不通过 key/portal 重挂编辑器。
- ChatWorkbench 延迟加载 GatewayChatSidebar；会话导航通过 portal 放入 AppSidebar。导航只过滤和展示，选择/新建/刷新调用既有受控命令。顶部与侧栏的新建命令额外通知 Shell 进入纯聊天面，即使已经是空草稿也关闭资源；不导航、卸载、清空脏编辑器或停止后台执行。不要用 conversationId=null 的 effect 关闭资源，空草稿下用户仍能主动打开文件。
- 资源显隐/专注和紧凑聊天选择归属当前已提交 navigation key，成功导航后记录新 owner；同路径重选、仅 query 变化、前进/后退均能重新显露目标。不得在可被 dirty guard 取消的 Link onClick 提前变更显示，也不能用 Outlet key 强制重挂。
- WorkspaceFilesNavigator 在右栏的空间目录内负责权限、文件操作、分页和复制引用。目录路径和游标属于资源标签。聊天中的 `workspace://` 引用保留空间、文件和固定版本身份。空间管理继续使用独立的管理页面。
- Gateway runtime、canonical timeline reducer、run store 和 renderer registry 继续独占聊天投影。不得按布局建立额外订阅、全会话详情 N+1 或第二个 composer。
- 选中会话与执行所有权不同。导航、隐藏、专注和窗口变化不能隐式 Stop；会话身份变化仍使用原 generation/session fence。
- 图片引用沿用 request/probe、preventDefault 和接收端 readiness 协议；只在接收端确认后显露中央会话，壳层不缓存待投递附件。

#### 3.6.4 交互、视觉与验证

- EN/ZH 文案使用同构 i18n key；light/dark 沿用现有语义主题变量。浏览器 fixture 使用主题提供者的 `theme` 存储键，并断言实际根节点主题。
- 显示资源、隐藏资源、专注资源和返回会话均有明确可访问名称。会话/编辑器不应为了布局动效重新挂载；紧凑导航沿用既有 Sheet 的焦点恢复与 Escape 行为。
- 资源路径用 DSH PathLabel 保留文件名和完整路径提示，旁边的目录菜单保留从空间根到当前父目录的全部入口。窄右栏编辑时需验证目录菜单、保存和放弃按钮在真实视口内可用。打开父目录后切回原文件，编辑草稿仍应存在。工作区生命周期门禁覆盖权限失效、归档/恢复和未保存编辑保护。
- `check:workbench-layout` 在开发和 production 下验证视口边界、单实例、草稿、路由、导航搜索/选择/新建及主题；`check:shell-performance` 保留导航开合预算与图片引用在延迟加载、换会话、换身份、源卸载和超时下的 fencing 回归。
- `check:automation-runtime` 验证窄资源列，`check:toast` 验证中央会话及紧凑导航模态层的通知可操作性；管理端 editor/mobile fixture 禁用 watcher/HMR，避免源文件编辑触发页面刷新干扰行为断言。
- `npm run check:conversation-workbench` 串行执行本工作台确定性门禁（含 production artifacts 和受影响的认证/工作区检查），避免多个浏览器门禁争抢帧预算。开发与 production 的导航性能都要求无关 AppSidebar render 为零，不能降低预算换绿灯。两种模式必须使用相同真实 owner 探针，并在计时前确认 shell/navigation/chat 初始计数全部大于零，不能把 fixture 初始化的零当成生产测量。生产性能检查独立构建带探针的 production bundle 至临时目录，不覆盖其它生产布局门禁使用的常规构建；报告记录插桩标识、产物目录及初始计数。
- 浏览器门禁通过稳定语义属性定位真实交互 owner，不把消息容器的直接父节点当成滚动区；历史定位使用 `data-chat-scroll-region`，保留真实滚轮输入、reading/following 与可滚动几何断言。稳定挂载的隐藏导航可以保留品牌 trigger，操作入口应严格选择唯一可见 trigger，不能用 first/force、放宽超时或删除断言掩盖重复匹配。独立输入用例须设置并核验自己的滚动前置条件；hook 忽略的按键仍可能触发浏览器默认滚动动画，不能假定固定 50ms 后 scrollTop 尚未变化。集成 fixture 同步实际组件所有权：联合验证树与 editor 的恢复时显式挂载单一经 useWorkspaceAccess 授权的资源树，不能假设统一导航仍内嵌整树；真实 Shell 的 HTTP mock 必须返回合法 DTO（如 invitations 数组），不能用 {} 冒充成功列表。
- 跨时间段验证后台轮询停止时，计数器必须属于同一 document 与 fixture module 实例；正向轮询与终态静默区间均校验 owner，保留原 +2、零新增和时间预算。页面刷新或模块重初始化不能冒充观察停止；失败记录 mock run 版本、文档导航、模块身份和 Vite 消息。单次诊断未复现不等于已修复，不以重跑覆盖原失败证据。
- 源码架构门禁约束函数/分支所有权时优先解析语法，不以两段代码相隔的字符数作为业务合同；仍保留 target/scope、异步身份与 ACK 边界断言，并用删除真实调用的负对照证明门禁有效。例如首发迭代交接在 accepted、cursor prime failure、admission failure 各自 body 内对账；已 ACK 后的观察错误不能撤销接纳。这类源码检查不替代浏览器或运行时行为验证。
- DSH 参考固定在 0.2.2-rc.5 / 2e39e70496aa02986ca6a820c5d497e816b69d7e；发行时保留 [第三方 notice](<public/third-party-notices.txt>) 的来源清单与完整 MIT。保留 Ineffable 品牌、Inter/Lucide、模型/环境/管理页和 Workspace 对象版本语义，前端默认连接 Rust Gateway，也支持通过 Workbench Host 转发已认证的请求。执行环境由 Sandbox 提供，普通会话沿用 Gateway 的归属。显式停止仍走原命令。
- 本地 HTTP fixture 不代替真实 Gateway/PostgreSQL/provider、生产部署、真实移动设备触控/软键盘、Safari/Firefox 及后台长任务的端到端人工验收。本地截图也不是 DSH 已连接 GUI 的同尺寸像素对照；没有独立实机证据时，只能声称源码支撑的结构适配，不声称完整产品或逐像素等价。

## 4. 网关接口规范（前端必读）

## 4.1 POST /gateway/v1/chat（stream=true）

用途：主聊天入口，返回 SSE 流。

请求体：
- channel: string，建议 web
- account_id: string | null，建议 default
- peer_id: string | null，会话绑定维度
- guild_id: string | null
- content: string，用户输入
- stream: bool，必须为 true
- auto_reply: bool | null，前端建议 false（由前端自己渲染回复）
- reply: object | null（通常前端无需传）

响应：
- Content-Type: text/event-stream
- 每个 SSE 事件 data 为 JSON 字符串

SSE data 结构：
1. 增量事件
   - type: delta
   - event: GatewayChatStreamEvent
2. 异常事件
   - type: error
   - error: string

GatewayChatStreamEvent 字段：
- event: string，例如 message、text_delta、reasoning_delta、tool_call_delta、final
- scope: string，main 或 sub
- role: string，assistant、tool_call、tool 等
- content: string
- metadata: object | null

状态码：
- 200: 成功建立流
- 流内 error 事件: 业务失败（例如 chat pipeline failed）

## 4.2 POST /gateway/v1/chat

用途：非流式聊天（一次性返回）。

请求体：同 4.1，但 stream=false。

响应体：
- output: string
- session_key: string
- agent_id: string
- send_result: ChannelSendResult | null

常见错误：
- 501: 未配置 chat handler
- 502: chat pipeline failed

## 4.3 GET /gateway/v1/channels/poll

用途：轮询 frontend channel 消息。

查询参数：
- channel: string，必填
- max: number，可选，默认 50，最大 200

响应体：
- messages: FrontendMessage[]

FrontendMessage 字段：
- channel: string
- to: string | null
- content: string
- metadata: object | null
- timestamp_ms: number

建议频道命名：
- 主流: session_key::main
- 子代理: session_key::sub

## 4.4 POST /gateway/v1/channels/send

用途：通过网关向指定 channel runtime 发送消息。

请求体 ChannelSendRequest：
- channel: string | null，建议显式传 frontend
- mode: string，平台模式（frontend 相关场景可由后端约定）
- target_id: string，目标频道或目标实体
- content: string
- metadata: object | null
- dry_run: bool
- msg_id: string | null
- event_id: string | null
- msg_seq: number | null

响应体 ChannelSendResult：
- ok: bool
- detail: string
- event_message: string | null

状态码：
- 200: ok=true
- 502: ok=false 或 channel sender 调用失败

## 4.5 GET /events

用途：网关全局事件总线（SSE）。

事件类型（type 字段）：
- session_changed
- subagent_spawned
- subagent_progress
- subagent_ended
- agent_message
- agent_completed
- agent_error
- ping

建议：该流用于全局状态看板，不替代 /gateway/v1/chat (stream=true) 主数据流。

## 5. frontend channel 插件行为约束

1. 队列模型
- 每个 channel 独立队列。
- 超过 queue_limit 后丢弃最旧消息（FIFO 截断）。

2. queue_limit 默认值
- 默认 100（runtime config 未提供时）。

3. poll 语义
- poll 会消费队列消息（取出即移除）。

4. 插件别名
- builtin:frontend
- frontend

5. 插件进程协议（内部）
- frame.type: request/response
- method: init/start/stop/send/health/broker_poll/broker_publish

## 6. 前端实现建议（可直接落地）

### 6.1 状态模型

建议至少维护：
1. peerId
2. sessionKey
3. mainLogs: token/tool/final
4. subLogs: Map<subagent_id, token/tool/final>
5. streamStatus: idle/streaming/error
6. pollStatus: active/stopped

### 6.2 事件归类规则

建议优先级：
1. event 以 text_delta/reasoning_delta 结尾 -> Token 面板
2. event 以 tool_call 开头 -> Tool 面板
3. 其他 -> Final 面板
4. metadata.scope=sub -> 子代理分组
5. metadata.tool_call_id 存在 -> 按 tool_call_id 聚合增量

### 6.3 可靠性与体验

1. SSE 断线后，在页面回到前台或网络恢复时触发一次补偿轮询。
2. 轮询与流式并行时做去重。
3. 在流结束（reader done）或收到 message 事件后将本轮状态标记为 completed。
4. 对错误事件提供可重试入口。

### 6.4 Agent 内建交互工具

1. 通用工具调用使用统一 shell 承担名称、状态、折叠和未知工具 fallback；工具专用内容通过 chat feature 内的 renderer registry 注入，不在通用 shell 中堆叠工具名判断。
2. `update_plan` 是会话级执行状态：从当前会话最新工具状态派生并展示在 composer 上方，不按普通工具 JSON 在消息流中重复展示。
3. `request_user_input` 使用结构化问题卡收集答案；提交后将可读答案作为下一条普通用户消息走现有 conversation send。工具调用及结果已经保留问题上下文，不调用 `/gateway/v1/runs/resume`；该接口仅用于 approval 等真正可恢复的 run。
4. waiting 状态应优先读取 tool result content 中的 `status=waiting` / `blocking_need`；transport metadata 的 success 只表示工具成功产生了等待状态，不能覆盖 human need。
5. 历史消息中的 waiting 工具只有在当前会话仍允许继续输入时才可提交；本地提交后立即标记已回答，历史重建时将紧随问题工具的下一条用户消息恢复为答案，避免重复发送或刷新后丢失选择状态。

## 7. 联调检查清单

1. 能否从 /gateway/v1/chat (stream=true) 收到 delta/error（event 内可含 message）。
2. 是否在 session_key 事件中拿到 session_key 并持久化。
3. 是否成功轮询到 session_key::main 与 session_key::sub。
4. 工具调用是否被正确归档到 Tool 面板。
5. 子代理输出是否按 subagent_id 正确分组。
6. 当后端返回 502/501 时，前端是否给出可读错误。

## 8. 代码依据

协议与行为来自以下实现：
- crates/plugin/channels/frontend/src/lib.rs
- crates/plugin/channels/frontend/src/bin/ineffable-channel-frontend.rs
- crates/plugin/plugin/src/process_protocol.rs
- crates/gateway/gateway-traits/src/lib.rs
- crates/gateway/gateway/src/methods.rs
- crates/gateway/gateway/src/event.rs

## DSH 工作台构建与验证

工作台左栏直接挂载固定版本的 `SidebarRoot` 和 `SessionNodeItem`。新建、选择与键盘操作共用聊天入口。插件、自动化和账户菜单进入现有产品页面，线上空间和机器目录由右侧 Files 提供。品牌、账号、运行状态取自 Ineffable。图标通过上游的 document sprite 随工作台挂载和卸载。

中央轨迹直接使用同版本的 `TrajectoryToolbar`、`TrajectoryTimeline` 和 `TrajectoryTable`。轮次、步骤、工具卡和图片均从现有时间线投影。相同调用的输入和结果进入同一条记录，历史翻页按稳定身份保留选中与折叠。模型观察仍由 Gateway 单独授权。从聊天定位一次调用，以及从记录回到原对话，均保留输入草稿。 `npm run check:dsh-resource-dock` 用浏览器验证 DSH 生产包，并用全新开发缓存复跑左栏、轨迹与图片权限交互。

所有构建共用 DSH AppFrame、登录、会话发送、时间线 reducer 和 Workspace HTTP 接口。`npm run build` 默认直连 Rust Gateway，`npm run build:workbench` 为同一界面启用 Host 转发。右栏按对象和可选版本打开资源。交付卡指定 v1 时，即使后来发布了 v2，标签仍展示 v1。用户从文件目录打开当前版时，编辑器读取打开时的最新版本。

文件历史按需展开，每页 30 个版本。翻页使用 Gateway 返回的对象游标，期间的新写入不改变已展开的分页位置。聊天交付卡读取成功工具结算中的 `workspace_changes`。它用本次提交的版本打开文件，有写入前版时也能从详情打开前版。旧工具结果如果只有空间、对象和路径，详情提供「打开当前版」。

在 Node 22、npm 和 tar 环境执行以下命令。首次构建校验仓库内源码包的 SHA-256 并解包至 node_modules 的构建缓存。Web 与 Host 均从同一份源码目录装配，来源与依赖分别以 vendor/dsh-source.json 和 package-lock.json 为准。

```sh
npm ci
npm run build:workbench
INEFFABLE_GATEWAY_ORIGIN=http://127.0.0.1:8787 npm run start:workbench-host
```

在另一个终端运行以下命令。两个地址均是受部署方控制的上游。浏览器沿用同源登录，Host 的每个调用和事件订阅都通过 Gateway 验证当前访问令牌。

```sh
VITE_WORKBENCH_TRANSPORT=host INEFFABLE_GATEWAY_ORIGIN=http://127.0.0.1:8787 WORKBENCH_HOST_ORIGIN=http://127.0.0.1:8790 npm run dev
```

Dockerfile.workbench 的 web 与 host 两个构建目标分别部署为 Web 和 workbench-host 服务。与 backend 加入同一应用网络，浏览器从 Web 入口登录。Host 只转发获准的会话与文件方法，Gateway 维护消息序号、事件游标和 run 终态。Host 重启后可用同一会话和原事件游标重连。

`npm run check:dsh-workbench-live` 从两个隔离测试账号登录，会创建测试文件及新版本，并向配置的模型发送一条消息。设置 WORKBENCH_SMOKE_URL、WORKBENCH_SMOKE_OWNER_EMAIL、WORKBENCH_SMOKE_OWNER_PASSWORD、WORKBENCH_SMOKE_OTHER_EMAIL 与 WORKBENCH_SMOKE_OTHER_PASSWORD。第一个账号需要可用的个人空间和默认模型，第二个账号对该空间和会话应没有权限。

默认生成 31 版后，在翻页时再写一版。设置 `WORKBENCH_SMOKE_HISTORY_SIZE=1000` 可用真实文件写入和浏览器逐页核对千版历史。冒烟同时校验旧版图片的预览像素和原件下载。

若要验收 Sandbox 的聊天交付卡，在测试环境绑定已注册的 daemon，通过会话将同一机器文件发布两次。第二次使用首次提交的 `expected_version_id`，每次按实际调用完成审批。将发生覆盖的会话 ID 设为 `WORKBENCH_SMOKE_PUBLICATION_CONVERSATION`。脚本从左栏打开该会话，用卡片分别访问前版和提交版，再与 Gateway 返回的对应原件逐字节比对。图片另核对实际渲染的预览像素。

「开始 → 工作区文件」进入右栏文件来源页。线上空间列出当前用户的个人和团队空间，机器目录按所选范围显示 Sandbox 环境。当前会话登记的工作目录随所属环境显示，可以直接进入。文件树的文件夹在原位展开，子项按需读取。路径与刷新在顶栏，空间根目录的创建和管理也从顶栏操作。文件打开为同一会话的独立预览标签，打开位置跟随发起操作的停靠分栏。浮动文件树打开预览时，原目录留在浮窗。

机器目录和文本读取复用 Gateway 执行句柄，继续观察使用原句柄。会话内的文件身份区分来源、对象和版本。右栏使用锁定的 DSH DockLayout，已访问的文件和目录标签在同一会话内保留正文、滚动、换行与展开状态。切标签或收起右栏时隐藏这些视图，首次打开才读内容，关闭标签和切换会话会释放视图。权限校验和文件变更继续作用于已保留的正文。正式标签布局和阅读位置按用户及会话保存，新草稿留在内存。运行生产构建后用 `npm run check:dsh-resource-dock` 检查来源、目录、读取次数和预览连续性，使用 `npm run check:workspace-navigation` 检查空间目录的刷新、写操作和访问限制。

终端标签关联原 Gateway 执行句柄。浏览器换取一次性凭证后用 WebSocket 传输按键、尺寸和回显，xterm 确认渲染后推进游标。切换标签、收起右栏或移动分栏保留屏幕，隐藏时释放连接。刷新、重连或登录令牌轮换后接回同一进程，已提交的退出输出可在 daemon 离线时打开。断线时丢弃待确认按键。关闭标签或切换会话释放观察。在终端输入 `exit` 可结束当前 Shell。退出或断线后可在原分栏新建，晚到的启动回执在返回发起标签时接入。当前会话中由用户启动的交互式终端可自动取得空闲输入权，接管其他写入方须明确操作。终端尺寸和主题跟随右栏，重新打开已退出的屏幕时复核访问权，权限失效时清除已展示输出。生产构建后运行 `node scripts/check-sandbox-terminal-browser.mjs` 验证这些交互。

源文件复用 DSH 的语言识别和代码预览，提供高亮、行号、复制和自动换行。线上当前版和固定版本按精确版本读取，预览接受有匹配扩展名的通用 MIME，编辑仍按原文件类型及空间写权限判断。线上内联预览限 1 MiB，机器文件按读取窗口展示并保留源行号，也可显式刷新当前窗口。运行生产构建后用 `npm run check:code-preview` 验证 TypeScript、TSX、Rust 和不可预览文件。
