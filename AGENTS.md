# Agent Development Notes

本文档是本仓库前端开发的执行须知，面向后续进入项目的 agent 和开发者。

完整架构规范见 `FRONTEND_ARCHITECTURE_REFACTOR_SPEC.md`。Gateway/API 对接规范见 `FRONTEND_DEVELOPMENT_GUIDE.md`。品牌与既有组件视觉基线见 `design.md`；会话优先工作台的信息架构与布局以 `FRONTEND_DEVELOPMENT_GUIDE.md` §3.6 为准，不恢复旧常驻右栏布局。

## 核心原则

1. 保持高内聚、低耦合。
2. 依赖链必须单向清晰：底层组件不依赖业务，上层页面只组合下层能力。
3. 不保留无职责中转层。只做 `export ... from ...` 的 page barrel 文件不要新增。
4. 不把一次性页面实现伪装成共享组件。共享组件必须有明确复用场景。
5. 架构重构优先保持行为，再改善结构。
6. Avoid unnecessary secondary labels and descriptions. Let the layout do the explaining.
7. Fix a bug at its cause, reasoning from first principles and established best practice. Do not patch over the symptom.

模型和运行环境目录复用 `useApiResource` 的 session 作用域快照与读取状态；后台刷新不撤销成功快照，读取失败不等于资源不存在，401/403/404 清除快照并显式重试。选择器、发送预检共用该资源，最终权限仍由 Gateway 校验。全局 chunk 重载冷却按真实尝试时间判断，不能用启动计时清除；显式重试也记录尝试时间。

普通聊天与机器人保留明确选择的 Sandbox。目录包含 `execution_availability` 时按环境 ID 读取执行权限与可用性，缺项不可用。可浏览的团队机器不一定有执行权限。仅旧目录未提供此字段时使用设备与环境状态。目录确认仍有权且机器离线时，普通输入仍携带原环境，允许使用其他已授权能力。目录缺失、撤权和读取失败不可按离线处理。机器文件和带环境标识的远端技能引用要求原机器在线，内置远端技能要求所选机器在线，附件选择器不得自动切换机器。仅 Gateway 明确返回 `503 selected_sandbox_not_ready` 时可把该次机器拒绝视为持久化前失败，其他 5xx 仍走原回执对账。

机器人列表和配置检查分别展示消息连接、机器可用性和最近私聊结果。按服务端 `sandbox_availability` 和 `last_chat` 投影，投递记录不能替代试聊结果。选定机器后可显式要求在线，自动任务和 Goal 保持严格。Sandbox 插件详情按环境展示当前能力目录与技能，改变环境或可用性后刷新，保留原选择。运行 `check:channels`、`check:composer-catalog`、`check:images`、`check:automation-runtime` 与 `check:builtin-plugins` 回归。

Sandbox 插件只为当前账号在 `/sandbox/tool-permissions` 返回的环境设置 Web 主会话默认审批权限。
输入框工具栏展示后续运行的只读、标准权限或完全权限。窄屏显示锁、盾牌或红色警示盾牌，保留可访问名称与当前状态，`/permission` 打开同一选择器。
只读属于整个会话，标准与完全权限的显式覆盖只匹配指定环境，未覆盖时跟随该环境的插件默认值。
子会话和无可配置环境的会话不可启用完全权限。切换到完全权限需确认，不扩大实际资源授权。
「设置 → 通用 → 新会话默认权限」复用账号会话偏好与版本。新草稿显式选择优先，未单独选择时使用账号默认，再跟随设备。
账号默认的只读不依赖机器，标准和完全权限只适用于创建时所选的本人设备。客户端提交偏好版本，Gateway 建会话时校验，版本冲突需重新核对。
新草稿显式选择在建会话时提交，运行请求不得自报免审批。已有会话按 revision 保存和校验回执。
运行 `check:settings-overlay`、`check:composer-settings`、`check:builtin-plugins`、`check:native-workbench` 覆盖上述入口和隔离。

认证入口可在服务端身份确认后预载 App 代码，与首次会话列表读取并行；App 与聊天的代码加载通过 `createDeferredModule` 共享 Promise 和成功/失败快照，以普通订阅更新挂载，避免历史启动等待 Suspense retry。仍由原路由错误页处理失败。代码预载不提前挂载业务组件，根入口和直达页面都等待当前 session 的初始 bootstrap 选择对账；同 session 后台刷新不卸载 Shell。 bootstrap 忙碌状态由同一 hydration 入口管理，覆盖登录、注册、storage 同步和刷新；按 session generation 结算并发读取，旧账号或较早返回的请求不能提前结束当前对账。中央会话代码延迟加载，首次挂载后资源面板开合或专注不卸载聊天实例；只共享代码，不能缓存身份或历史。`check:auth-isolation` 覆盖慢列表、选择/账号切换与模块失败。

工具和生成图片的 Workspace 变更事实在实时事件、正式历史页与 resume 投影中共用同一通知入口，按可信片段/调用或不可变版本身份有界去重。通知只使树与已打开资源重新验证当前状态，不重放历史删除；文件读取返回后重新检查路由、读取身份、基准版本和未保存草稿，后台刷新不得替换草稿或重挂载编辑器；成功、失败与 finally 共用同一读取所有权，迟到错误不能覆盖较新的保存结果。

## 前端分层

### `src/components/ui`

基础 UI primitive。

允许：

- `Button`
- `Input`
- `Textarea`
- `Select`
- `Badge`
- `Card`
- `AlertDialog`
- `Skeleton`
- `Tooltip`

禁止：

- Gateway/API 请求
- app session
- feature 业务 copy
- 页面状态和业务流程

### `src/components/app`

全项目应用底座组件。

当前标准组件包括：

- `AppPage`
- `PageHeader`
- `AppToaster`
- `AppDialog`
- `Notice`
- `EmptyState`
- `ErrorState`
- `DataState`
- `AsyncButton`
- `FormSection`
- `FormField`
- `ToggleField`
- `DataTableShell`
- `StatusBadge`
- `AppMetricPage`
- `AppSectionCard`
- `AppSearchBar`
- `AppLineChart`
- `AppBarChart`

新页面默认优先复用这里的组件，不要在 page 内重新定义通用 shell、field、dialog、empty、error、status badge、table shell。

### `src/lib/app`

跨功能交互和策略服务。

当前标准服务包括：

- `notify`
- `normalizeAppError`
- `confirm`
- `useApiResource`
- `useAsyncAction`

请求错误、通知、确认弹窗、通用资源加载状态必须优先走这里。

`useApiResource` 的同键缓存和已挂载订阅者共用唯一 entry snapshot。读取按 revision 与在途请求
identity 提交；`setData`、invalidate、clear 都撤销旧读取的写入权，迟到成功/错误均不得回填。
invalidate 唤醒现有订阅者重新读取，clear 立即清空展示并保留身份屏障；下一次显式加载或新身份
初始化再取数据。mutation updater 只执行一次且不在 React state updater 内写缓存。无 cacheKey
的请求随 load 参数变化重新加载。运行 `npm run check:api-resource` 验证真实 hook 与 StrictMode。

### `src/features`

业务功能层。

允许：

- domain state
- domain model
- feature API adapter
- feature-specific components

禁止：

- 定义全项目通用 UI 模式
- 依赖其他 feature 的内部实现
- 复制 app 层已有的通知、确认、错误、表单、空态、加载模式

### `src/pages`

路由组合层。

职责：

- 选择 session/context
- 调用 feature/API/hook
- 组合 app components 和 feature components

禁止：

- 页面之间互相依赖
- 新增 `src/pages/shared` 这类跨页面共享组件目录
- 新增只做 re-export 的 page 文件
- 本地重复定义通用组件
- 直接使用 `window.alert` / `window.confirm`
- 手写通用 HTTP 错误分类

## 依赖方向

推荐方向：

```text
routes
  -> pages
    -> features
    -> components/app
      -> components/ui
    -> lib/app
    -> lib/api
```

禁止方向：

```text
components/ui -> components/app
components/app -> pages
components/app -> features
features/a -> features/b internals
pages/a -> pages/b
pages/* -> pages/shared
routes -> page barrel -> real page
```

`router` 应直接 import 真实页面模块，不通过无职责中转文件。

## `shared.tsx` 使用规则

允许保留的 `shared.tsx`：

- 只服务同一目录下的强相关页面。
- 包含真实业务共享逻辑，例如 payload 默认值、数据转换、目录内页面壳、权限占位。
- 不被目录外模块依赖。

不允许的 `shared.tsx`：

- 只从 `components/app` 转发组件。
- 只做 barrel export。
- 让业务页面感知无意义的技术中间层。

如果 `shared.tsx` 只是转发，应删除并让调用方直接依赖真实模块。

跨页面复用的展示组件、页面壳、指标面板、搜索栏、空态和错误态必须进入 `src/components/app`，不要放在 `src/pages/shared`。

## 请求、错误和通知

- 所有认证 API 请求冻结发起时的登录 session，跨会话旧 token 不得被替换为新会话 token；
  同 session 的 JWT sid 仅用于浏览器隔离，授权仍由 Gateway 校验。请求、401 续期/重试和
  JSON body 读取后统一复核身份。AppSession hydration、storage 同步、logout 与列表应用
  同时校验 session generation；身份变化使在途初始化失效并清空用户投影。
  Refresh promise 与 Web Lock 均按 session 隔离；429/503 等临时错误保留会话，只有明确的
  refresh 401 才判定凭证失效。认证适配器 identity 跨 StrictMode effect replay 稳定，
  在 layout effect 注册，先于子组件加载请求。

- 修改密码复用账户认证接口：当前密码、新密码确认及邮件验证码只保存在表单内存，成功后清空；
  账户概览只展示安全设置入口，点击后使用 AppDialog；取消清空敏感输入，保存期间不允许关闭，
  成功关闭并在设置行提示。验证码重发冷却跨弹窗开关保留，迟到发码提示按打开代次隔离。
  验证码目标邮箱由后端身份裁决。表单按 user/session 隔离，迟到响应不能写入新账户；
  修改成功与设备列表刷新失败分别展示，不因刷新失败误报密码未保存。
  密码与验证码请求必须向共享 requestApi 传入 expectedSessionId；首次发送、令牌刷新和重试
  均校验会话身份，不能借新账户令牌重发旧敏感请求。迟到刷新不能恢复或退出另一个登录会话。
- 列表概览、指标和图表禁止通过 `items.map(async item => loadDetail(item.id))` 批量制造 N+1 请求；优先使用后端 summary/batch API。用户主动展开单行详情时才按需请求 item detail，并缓存已加载结果。
- 管理端 usage 趋势只消费 Gateway 返回的固定范围、实际粒度和补零时序；前端不得从月度账本
  反推日/小时趋势，也不得让趋势范围改变月额度或计费周期。UTC bucket 只在展示层按当前
  locale 格式化。
- 同一页面生命周期内相同参数的并发加载应复用 in-flight Promise，避免 React StrictMode、重复点击或多个入口同时触发相同请求；请求结束后清理，显式刷新仍可重新加载。
- React state updater 必须保持纯函数，禁止在 `setState(current => ...)` 内发请求、通知或写外部状态；先计算交互意图，再在 updater 外执行副作用。
- 需要登录态的 JSON、SSE、流式发送和沙箱预览请求必须通过 `requestApi` / `requestApiJson`，禁止在 feature 或 page 中直接 `fetch` 绕过静默续期。
- access token 认证失败只允许静默 refresh 并重试原请求一次；同一标签页复用 in-flight refresh，支持 Web Locks 时还应避免多标签页重复 refresh。
- refresh 成功必须同步 React session 与 localStorage；只有 refresh token 明确无效或重试后仍未授权才清理会话，网络和服务端临时故障不得误登出。
- 认证过期不得通过 `window.location.reload()` 恢复；页面激活、网络恢复和到期前续期由 `AppSessionProvider` 统一管理。

不要直接写：

```ts
error instanceof Error ? error.message : "请求失败"
```

应使用：

```ts
const appError = normalizeAppError(error, {
  fallbackMessage: "加载失败。",
})
notify.error({
  title: "加载失败",
  description: appError.message,
})
```

通用资源加载优先使用：

```tsx
const resource = useApiResource({
  enabled: Boolean(accessToken),
  load: () => loadSomething(accessToken),
  errorMessage: "加载失败。",
})

return (
  <DataState
    state={resource.state}
    error={resource.error}
    empty={resource.data?.items.length === 0}
    emptyTitle="暂无数据"
    onRetry={resource.reload}
  >
    ...
  </DataState>
)
```

流式 chat 等特殊状态机可以保留 feature-specific 状态，但错误归一化和用户反馈仍应走 app service。

全局通知复用唯一 `notify -> AppToaster`。Toast viewport Portal 到 body，层级高于 Sheet/Dialog；
通知本身可交互，空白区域穿透，不因移动全屏聊天而新增局部 toaster 或取消模态约束。
运行 `npm run check:toast` 验证真实壳层中的通知先后顺序、触摸关闭与草稿保留。

## 多会话运行状态

- 左导航壳层开合由 CSS 执行，导航/聊天边界保持 memo；文件行不为 tooltip 可见性订阅
  整个 Sidebar context，避免展开/折叠重绘完整业务树。会话列表与工作区树分别滚动，
  长资源树不能将会话搜索、新建入口移出视口。
- 中央聊天首次挂载后，隐藏/专注资源、路由与断点切换均保留同一实例、草稿和运行订阅。
  Workspace 图片引用等待首次挂载只做 UI readiness 握手；图片仍由发起组件持有，提交仍由
  唯一 composer 同步接受。跨等待冻结 session/selection version，卸载、切换身份/会话、
  超时后不得迟到投递，也不在壳层建立附件队列。
  选择快照的同步 ref 负责即时 fencing，同一快照经 context 发布只读投影；列表恢复和
  Workspace hydration 自动替换选择、重复选择当前会话/空间都必须推进并发布 version。
  已挂载接收者按其渲染快照校验，不能等待无关重绘恢复，也不能接受替代会话的迟到意图。
- 刷新请求分析区分 Vite 源码模块、开发 StrictMode 重放和 Gateway API。邀请角标与通知页
  使用同一 session 作用域资源缓存。`npm run check:shell-performance` 验证实际壳层的渲染
  次数、动画帧、请求增量与引用身份；build 后加 `-- --production` 验证生产包。

- 会话标题编辑复用 Gateway rename 接口，不调用模型；编辑器按 conversation identity 隔离，
  每次打开/关闭递增请求代次，迟到保存结果不能关闭或覆盖新编辑草稿。
  同会话重命名请求串行提交，成功后用 canonical title 更新列表并使旧列表读取失效；
  不把保存成功后的列表刷新失败报告为保存失败。
- `selectedConversationId` 只表示当前查看会话，不能作为唯一活跃 run 的全局状态。
- 切换、新建或关闭聊天面板只能中断当前浏览器订阅，不得调用 stop；停止必须来自用户对指定 conversation 的显式操作。
- conversation 的 live 状态以后端 `current_run.is_live` 为权威，浏览器本地状态只负责即时反馈和恢复加速。
- SSE/event 恢复游标必须按 `conversationId` 分区保存，终态清理只能删除对应 conversation，不能覆盖或清空其他后台会话。
- 人工回答或审批的 resume receipt 为 streaming/resuming 时，复用现有 SSE 订阅并使用同一个 conversation cursor；轮询只作连接失败或提前结束的补拉兜底。canonical 用户回答后创建新的 assistant 展示边界，旧连接回调不得写入替代连接或新选择的会话。
- 会话列表应展示运行中、等待操作、失败和完成未查看状态；后台刷新必须复用 in-flight 请求并保持有界频率。
- 第一版只对当前会话维持实时展示，后台会话通过 conversation 列表刷新和 event cursor 补拉恢复，不维护无限 SSE 连接。

## Agent Run 前端运行时

- 首屏与未完成首屏时的页面激活补拉共享同登录态、会话的在途最新页请求；操作、生命周期和已观测新事件后的刷新默认读取新快照，包括没有 watermark 的 AwaitingHuman、失败及队列操作。刷新屏障立即登记，后续普通读取共享新快照；仍按原会话与请求 generation 投影，不缓存完成后的历史页。
- Workspace 文件选择器只在打开 @ 菜单时按空间/目录/关键词分页读取；不全量扫描。查询按认证、会话和查询代次隔离，错误明确展示并可重试。文件引用的唯一草稿是 canonical composer 正文中的 workspace://workspace/object/version；@、同源复制引用粘贴共用该表示，发送后由 Gateway 鉴权并固定版本，图片复用现有 images。引用文件不自动激活 Agent/Skill。
- 同一图片版本同时来自文件引用与参考图入口时，按 workspace/object/version 合并展示；删除图片同步清理正文中的对应引用，不能由发送预检再次补回。引用 footer 只剥离自身分隔符，不裁剪用户正文换行。运行 `npm run check:file-references` 覆盖光标/分页/键盘可见性、跨空间剪贴板、查询/剪贴板错误反馈和双入口移除。

- `runtime/conversation-run-reducer.ts` 只根据 canonical lifecycle event 更新业务状态；
  transport EOF、断线和重连只能更新 connection state，不能生成 completed/failed。
- `ChatRuntimeStore` 按 conversation 隔离 run、cursor、terminal 与连接状态；所有 live/replay
  event 必须先通过 identity、run_id 和 seq 校验再进入 UI projector。
- `ConversationRuntimeController` 只管理浏览器订阅和取消。切换会话调用 disconnect，不调用
  后端 stop；用户显式 stop 仍针对指定 conversation。
- `conversation-event-projector.ts` 是 assistant/tool/subagent 输出的唯一 live projector。
  前端不解析 `tool=... call_id=...` 文本头，也不根据 tool output JSON 子串推断状态。
- 当前可交互的 blocking need 只从 `current_run.pending_need` 与 `run.awaiting_human` lifecycle
  对账，稳定身份是 `(run_id, need_id)`；tool result 可以更新同一 Web Node，但不能自行结束
  assistant entry 或创建第二张问题卡。刷新恢复不得从工具正文猜测 need 是否仍有效。
- SSE byte parser 只能保留在 `src/lib/api/chat/sse-stream.ts`；feature API 复用该 parser。
- product chat 只消费 v1 canonical event kind。legacy event 转换属于 gateway，不能重新放回
  React 组件或前端 normalizer。
- 尚未持久化的新会话应先读取 Gateway 返回的当前套餐能力策略，并允许用户形成单份本地
  selection 草稿；首次发送携带该草稿，由 Gateway 裁决和持久化。静默 token 刷新只能更新
  policy 并重新校验草稿，不能覆盖仍被允许的用户选择；已有会话未完成自身 hydration 时
  不得继承其他会话或新会话的 selection。

## Conversation Web Plugin 渲染

- Assistant 的 text、reasoning、update、tool、subagent 与声明式 Plugin view 必须先投影为
  `WebNodeView`，再由唯一 `WebNodeRendererRegistry -> WebNodeSeat` 路径渲染；不得恢复
  内置 JSX switch、feature flag 双轨或第二套 Plugin 容器/状态模型。
- Default Web Plugin 的固定 renderer 与扩展 renderer 共用 node identity、视觉调度和
  fallback。扩展 renderer 只负责展示，不得修改 canonical transcript、run lifecycle、
  terminal watermark 或 Agentic/Gateway 状态。
- `request_user_input` 提交的回答是 Gateway canonical user message。回答只按 receipt 的 message id 接管；问题在 AwaitingHuman
  时先完成 canonical handoff 才开放提交；问题卡仅保存 `responseMessageId` 并标记已回答，不保存答案正文。
  回答与问题只按 `(run_id, need_id)` 关联，在同一个 timeline reducer 中兼容实时和跨页加载。
  同一 run 的回答后续输出必须创建回答之后的新 assistant entry；提交跨 await 固定会话与
  request generation，旧响应不得串写新选择。resume receipt 的 streaming 是后台继续执行，
  不能解释成 completed。恢复读取在每个 await 后核对会话、run、epoch 和请求代数，旧请求
  的 finally 只能释放自己的 recovery ownership；历史 prepend 不得淘汰后续 live entry，
  canonical handoff 必须覆盖对应回答边界和 watermark。
- canonical reducer/projector 即时消费全部事件；高频正文、reasoning 和 tool argument
  视觉更新由 frame scheduler 合并，每帧至多发布一次。terminal、error、awaiting-human、
  approval 和显式 stop 必须立即 flush。
- 流式 Markdown 只重算不稳定尾块；settled 后全量解析并按需高亮。HTML 保持禁用，代码、
  表格和长文本只能在消息列内部滚动，不得撑破 docked/fullscreen 布局。
- Plugin metadata 只接受版本化、声明式、限大小的 JSON payload；禁止 remote module、脚本、
  HTML、CSS 与 iframe。unknown、schema mismatch、payload 非法及 renderer exception 均使用
  统一 fallback card，不能中断同 turn 其他 Node。
- Workspace artifact view 只消费已授权 tool result 中的 object/version 引用，复用现有
  Workspace 路由与鉴权；不得把文件 bytes 放入事件、Node payload 或未经鉴权的 raw 请求。
- 工具折叠行由唯一 `tool-call-presentation` 从当前操作参数生成稳定的动作与目标；结算后只补充
  结构化结果，不用 stdout/文件正文替换动作。聚类操作和 `tools.call` 共用此投影，历史与实时
  共用 Tool WebNode；旧工具名走通用 fallback，不恢复调用别名。终端观察已返回不代表命令
  已退出成功。命令卡展示用途、工作目录、运行状态、退出码及已有输出，并标明截断。
  命令的完整参数、执行句柄、游标和原始结果通过「查看」定位到轨迹。
  `npm run check:tool-actions` 覆盖工具行的生命周期、实时/历史一致性、中英文和移动端布局。
  动作与目标从同一投影拆分为操作图标和纯文本标签；标签不生成未经鉴权的文件链接。
  紧凑工具行从左至右显示动作、纯文本目标和结果摘要。普通成功保留可访问状态，已有错误摘要的
  失败行使用红色摘要并保留可访问状态。观察已返回、结果未知和待保存仍有明确提示。
  技能展开读取本次已记录的说明。委派摘要使用调用的用途，展开读取实际任务说明与真实回执。
  批量委派按请求顺序展示说明。回执覆盖整个请求批次时按回执标记拒绝位置，否则只显示拒绝原因。
  工具调用成功仅确认该调用返回，子智能体状态和是否完成从回执读取。
  文件与搜索展开显示已记录的内容、变更或匹配结果。Workspace 对象和版本可从独立按钮经
  右栏打开，引用来自对应工具的结构化结果或已提交变更。网页搜索词和目标 URL 随同一工具行
  从运行到结算保留，网页来源按版本化结果解析。
  窄容器优先显示动作与目标，结果摘要换行。
- 运行中按事件顺序直接展示过程与阶段回复。运行提示使用 reducer 接受的当前 run 与 Gateway
  开始时刻，断开时暂停计时。工具参数生成、等待派发、执行和结算共用同一条工具记录。
- 对应答复的 `run_status` 确认成功且所有已加载片段完成 canonical 接管后，完成行可收起
  过程。展开后按原生回复边界查看各组，独立阶段回复与完整最终答复始终可见。有明确最终答复时，
  与工具同片段的纯文字 commentary 随已结算批次收起，展开总入口即可阅读。执行状态按同一
  pane 和 run 内的 execution_identity 关联后续终态回执，早期运行提示随之更新，调用原始结果保留。
  同一 run 的审批前过程可独立收起。已批准回执、审批卡与原始未启动工具按 run 和 need 对应，
  续跑片段须归属该回执的消息身份和序号，且最终答复与沿途各段均已正式接管。连续审批按同样规则
  逐段确认。审批时的无阶段文字与部分答复保留可见，不能单独证明已完成。审批卡和答复保留
  各自位置，前段不生成额外答复或空标题。
  最终答复的复制范围
  继续由 canonical `assistant_phase` 确认。声明式插件视图不形成正文边界。已停止的轮次在已加载
  片段全部完成 canonical 接管后，按相同输入边界将已结算过程收进「已停止」行，不要求有最终答复。
  存在失败操作时在停止行提示，展开直接按原顺序查看。前插历史页补齐片段，保留尾页的运行状态、
  答复序号与手动开关。总入口按尾段输入归属记录开关，子组按后方正文片段或压缩记录定位。
  整轮失败、暂停或等待时保持过程展开。调用结算后仍在排队或执行的操作、结果未定或待保存的操作、
  图片、人工操作和声明式插件 fallback 始终可见。Workspace 产物汇总在所属 run 完成、失败或
  取消后显示，等待人工操作或暂停时继续隐藏；工具行和文件变更通知不受影响。分组不跨用户/人工回答边界，展开保持原
  Node 顺序和 identity，所有行仍复用同一 registry 与每个 pane 的单一虚拟窗口。
  外部子 Agent 回报取自 Gateway 核对信箱后的 `input_progress.agent_report`。同一 run 接纳的
  guided 回报按投递 epoch 与输入锚点进入过程树，展开可读原文。同一 run 恢复后，
  Finalizer 确认的精确回复归属可接续先前已接纳的回报。旧回执按消息 ID 补取来源。
  排队后启动的独立 run
  拥有自己的过程与回答；真实用户引导仍划分答复。展示层保留底层输入和工具的独立身份。
  手动开关是面板内最多 512 项的 UI 偏好，按过程边界隔离并跨行虚拟化保留；完成前的展开
  随完成行及各组独立更新。自动收起与完成总分组的结构切换在焦点操作或选区存在时暂缓。
  失焦/清除选区后继续；不以滚动距离阻止收起，避免长结论增加高度时永久保持展开。
  `npm run check:chat-web-runtime` 与 `npm run check:chat-browser` 覆盖语义和真实 Chrome 交互。
  展开的过程沿正文轴平铺，延用每个 pane 的单一窗口和稳定行 key。整轮总览后的直接内容留 16px，
  组标题到首条明细留 8px，连续过程行相隔 4px。正文前后留 12px，折叠前置过程后正文仍按此间距。
  思考、工具行与组标题共享 24px 基准和左侧图标，
  悬停或键盘聚焦时原位显示展开箭头。连续工具保留独立行，正文、产物和 fallback 保持既定
  可见性；浅深主题和窄容器均须检查。
  已完成过程组复用工具行的操作识别，按独立调用次数汇总，次数相同按首次出现排序，标题最多显示前三类。
  组标题沿用过程行的类别图标和展开反馈。
  无输出身份的生命周期/进度事件若投影未改变 pane 或子 Agent 状态，只推进事件覆盖游标，
  不注册需要 canonical 接管的空片段；判断依据是投影状态，不是事件名白名单或可见正文。
  独立 phase、分割标签缓冲、图片、插件和子 Agent 即使没有正文也须保留。完成回归必须
  包含生命周期穿插的真实 Sidebar SSE 链路，验证无需刷新及 terminal 历史失败时的接管。

## 国际化

- 用户可见文案必须通过 `i18next` 资源输出，不在 page、feature、app service 或 UI primitive 中新增硬编码业务文案。
- 中英文资源必须同步维护；新增或修改资源后运行 `npm run i18n:check`，确保资源键、插值参数和静态翻译键引用一致。
- 日期、数字、紧凑数字和相对时间必须使用当前应用 locale；通用格式化通过 `getCurrentLocale()` 获取语言，不硬编码 `zh-CN` / `en-US`，也不依赖运行环境默认 locale。
- 语言资源保持独立构建 chunk，避免双语文案进入主入口包。

## 主题

- 当前只向用户提供浅色、深色和跟随系统三种明暗模式。
- 用户选择和实际生效模式必须分开处理：`theme` 表示用户选择，`resolvedTheme` 表示最终生效的浅色或深色。
- 组件必须使用 `background`、`foreground`、`primary`、`accent`、`ring` 等语义 token，不直接依赖具体主题色。
- 未来扩展色彩主题时，通过根节点 `data-color-theme` 管理色彩家族；`.dark` 只负责明暗模式，不把色彩家族和明暗模式合并成单一主题值。
- 在第二套可用色板落地前，不增加色彩主题入口、空 Provider 或无实际职责的持久化状态。

## 确认弹窗

不要使用：

```ts
window.confirm("Delete?")
```

应使用：

```ts
const confirmed = await confirm({
  title: "确认删除？",
  description: "此操作不可撤销。",
  confirmLabel: "删除",
  variant: "destructive",
})
```

## 表单和状态组件

通用字段：

- 使用 `FormField`
- 使用 `FormSection`
- 布尔开关字段使用 `ToggleField`

通用状态展示：

- 空态使用 `EmptyState`
- 错误态使用 `ErrorState`
- 资源态使用 `DataState`
- 状态标签使用 `StatusBadge`
- 表格外壳使用 `DataTableShell`
- 数据表格按表格容器宽度设置列优先级：核心列始终展示，次要列使用命名容器查询渐进展示，极窄宽度由横向滚动兜底
- 列表页搜索、筛选和主操作使用 `AppListToolbar`
- 趋势和概览图表使用 `AppLineChart` / `AppBarChart`，底层基于 shadcn `ChartContainer` 和 `recharts`
- 普通表单动作直接使用页面或弹窗现有布局，不新增无语义的按钮组壳

不要在页面内新增本地 `Field`、`TextInput`、`ToggleField`、`StatusBadge`、`ErrorNotice`、`EmptyState`，除非它们有明确且不可复用的业务语义。

单控件使用 `FormField` + `FormControl`，将稳定 ID、label、description/error 关联到真实 input 或 trigger；复合选择器在内部 trigger 接入，不能把 ID 放到 Select/Popover root。多控件使用 `FormField group` 并为各成员提供独立名称。已有显式 htmlFor/id 继续配对保留。管理编辑器的保存、错误和 finally 必须持有同一打开代次和 session 的写回权。

## 工作台布局与页面密度

- 工作台与挂到 body 的菜单、悬停提示共用 DSH 的 `--dsw-font-family`。字号和行高随对应控件，平台字体按主题字体栈回退。
- 在同一页面或弹窗内按用途比较字号、行高、字重、图标与留白。先核对文字起点和分组关系，
  再检查组内的大小比例和视觉重心。同用途的元素复用现有组件及其尺寸变体。[DSH UI 设计原则](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6/docs/ui-design-review-cases.zh.md)
- `AppPage` 功能页标题为 20px、28px 行高、500 字重。插件条目名称为 14px、20px 行高、500 字重，
  摘要为 13px、18px 行高、400 字重。次要工具栏操作可复用 `Button size="toolbar"`，桌面使用
  32px 高度、13px 文字与 13px 图标。窄屏页头操作保持 44px 高点击区，图标刷新使用 44×44px
  区域和 16px 图标，缩略显示仍保留可访问名称。
- 窄内容区的页头说明使用页头全宽。列表搜索、筛选和操作按列表容器宽度排列。
  弹窗关闭按钮沿标题行对齐，桌面点击区为 32×32px，窄屏为 44×44px。
- 图标的点击区、底板、SVG 外框和可见轮廓分别核对。工具栏图标与标签共享前景色，
  插件识别图用各自的颜色，居中放在统一的 48px 底板内，外框为 22px。
  在实际大小下比较线条、留白和可见中心，并在明暗主题中检查相邻元素。[DSH 图标规范](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6/.agents/skills/dsh-client-ui-ux/references/icons.md)
- 左栏固定品牌/折叠、新对话与底部设置/账号；中部全局入口和会话列表按 DSH 协调滚动。
  36px 浏览标题按需展开搜索（Escape 清空关闭归还焦点），会话行 32px；不把完整文件树与会话上下分区。
  默认以 Sandbox 环境和相对路径标识的工作目录分组。未关联的会话归入默认目录。视图可切换到目录树或平铺。
  默认组的「新建会话」打开不绑定目录的草稿。打开、重命名和移除目录的菜单只用于已登记的目录。
  草稿和已有会话从输入框的 Sandbox 菜单切换工作目录，输入框上方不单列目录，复用左栏的目录登记与移动接口。切换时冻结当前会话、草稿身份和执行环境，
  等持久化完成再发送。已有会话跨环境切换需确认，机器不匹配时标明目录未生效，不沿用其他机器的审批。
  左栏和输入框共用会话级移动锁。移动成功以写回执为准，列表刷新失败不能撤销。回执丢失时单读会话确认，
  确认失败则暂停发送并允许重查，禁止自动重发移动请求。
  分栏浏览保留最近三级，父列只用于导航。切换目录后重新读取当前目录，读取完成前不可确认，换机器清空旧列和历史。
  目录浏览和新建只接受 Sandbox 内相对路径。新建按单次请求提交，中断后按原执行句柄观察，禁止自动重发。
  会话按置顶和最近活动排列，手动顺序按账号保存在当前浏览器，拖拽限于同组且置顶状态相同的会话。
  悬停菜单、右键和 Shift+F10 操作所在行。视图可同时显示归档，或单独查看并恢复归档会话。
  组展开时默认显示前五个会话，每次再展开五个，保留组内置顶和当前会话。搜索覆盖折叠的会话。
  左栏打开且浏览普通会话时，按 Gateway 游标逐页补齐较早的会话。后台刷新有界首屏，按 ID 分批对账已加载的旧会话，并单读需要核对的当前会话。
  个人和团队空间从右栏打开。移除工作目录只解除导航关联，不操作目录文件。
  搜索原位展开。展开的目录图标使用主题蓝色。目录及会话行共用整棵列表的 DSH AnimatedRows 动效，
  折叠时其余目录平移，子项退场。SidebarRoot 负责滚动交接，滚动条随列表所在 DOM 的指针和焦点显隐。
  减少动态效果时直接切换，搜索结果按当前查询直接呈现。
  全局面板有未固定项时显示「更多」。取消固定后焦点转到「更多」，固定最后一项后回到面板入口。设置从底部账号菜单打开。
  搜索先匹配当前列表的标题和 ID，输入两个字符后向 Gateway 分页查询自己的历史正文。列表之外的命中也能打开。
  已读以当前用户在 Gateway 保存的 run/epoch 为准。对话页展示了覆盖该终态事件且属于该运行的正文，或用户明确标记时才确认。手动设为未读在当前页面停留期间保留。轨迹与资源专注页保留未读。
  Conversation 无 workspace_id，不能伪造绑定或过滤；/chat 不加载 directory。
  原文件树唯一 owner WorkspaceFilesNavigator 随权限、CRUD、分页、事件和引用迁到资源根；
  目录所在路径与分页游标属于资源标签。AppSidebar 不订阅 presentation context，由叶子消费，开合零无关 render。

- 默认 /chat 展示中央会话；获准的 DSH 结构迁移采用 280px 左栏（拖拽 264–420px）、
  56px rail；小于 1024px 自动 rail，小于 768px 才是 modal drawer。导航呈现与内容可并排
  是两个维度，不能共用一个 compact boolean。右列默认 45% 视口、最小 300px、最大 70%，
  先缩/退出右列再侵占中央 400px 保留区；不足时同一资源进入专注面。
  中屏自动 rail 仅是进入断点/新资源时的默认值，不能永久覆盖手动展开；资源不足并排时
  退出右列到同一专注面。临时展开不写桌面偏好，关闭资源不重置已明确的导航选择。
  拖拽偏好仅当前登录 session 存活，刷新重置；resize 计算夹取不回写偏好。
- 会话网址为 `/chat/:conversationId` 或 `/chat/new`，`/chat` 恢复当前会话。浏览器历史只记录会话和全局页面。右栏按用户与会话保存资源标签，打开目录、文件和固定版本时通过资源标识定位。个人空间和团队空间都是「文件」中的来源。全局业务页由 Outlet 展示，设置由 Shell overlay 拥有。跨断点保留最近交互面及 portal owner。
  资源 header 保留完整祖先 breadcrumb 和 leading/trailing；拥挤时换行，不将链接挤成零宽。
  会话头包含 40px 标题行和对话/轨迹标签。标题和会话操作由唯一 runtime portal 到稳定 Shell 槽位，
  长标题省略并保留完整 title。选择视图按本次登录的会话记忆，保持当前地址、草稿和原对话滚动区。
  附加视图来自当前会话槽位中拥有可显示标签的注册项。切到轨迹及附加视图时共用同一个输入实例，
  会话活动面板根据中栏剩余空间停靠或浮出，面板详情按登录会话与当前会话隔离。
  草稿保留资源和移动端导航入口。专注资源和全局页提供返回会话操作。
  新建、搜索和切换会话由左栏统一提供。首条输入被接收后，草稿的资源标签转入该会话，正式地址替换草稿历史项。
  编辑中的文件由会话内的编辑器保存草稿，关闭最后一个未保存的文件标签时确认。复制引用使用 `workspace://空间/文件/版本`。
- 消息和输入卡共用扣除同一滚动条与侧边留白的可用宽度。正文默认取中栏的 64%，范围 680–880px。
  拖动时下限为 640px，上限取 640px 与中栏宽度减去 176px 中的较大值。宽度偏好保存在浏览器。
  窄屏和右栏展开时按实际可用宽度缩小，输入卡与正文同轴且比正文宽 32px。
  聊天 scroll/window owner 唯一；sticky composer 与消息共用原滚动区，阅读历史不因 delta/resize 拉尾。
  轮次刻度用有 canonical 顺序的用户输入定位，指导输入、人工回复和任务汇报保留在对应轮次内。
  跳转复用消息虚拟窗口的锚点恢复。轨迹选择按稳定记录 ID，模型计时与重试按 run、epoch 及模型步关联。
  轮次刻度也按可见区渲染，翻页和键盘移动保持实际轮次标识。输入与标记渲染保持有界。
  模型在输出前失败时，依据 Gateway 返回的运行和触发消息标识展示已结算的重试记录。
  恢复成功的重试紧邻所属模型步的输出，随过程展开。导致本轮终止的重试组只在失败提示前展示一次，
  保持在整轮折叠栏外，展开或重新加载后位置不变。
  同一轮失败只在最后一条回复下方提示一次，无输出时放在触发输入下。失败原因来自同一轮次的标准错误码。
  空闲时可确认重新发送已接纳的原始请求，沿用当前配置，保留旧回复和工具记录。
  已接纳输入的运行失败归属对应轮次。发送请求被拒绝时由操作通知反馈。
  会话统计随选中会话的详情、主模型步骤用量与正式消息对账更新。步骤事件只唤醒合并读取，
  同一活动页面最多每秒发起一次过程统计请求。暂时失败按水位重试一次。读数使用 Gateway
  的同一聚合，按快照水位和会话代次接管，运行中读数同时校验当前 run 和 execution epoch。
  输入框下方预留指标行，只有收到相应数据才展示指标。最近运行用量按 run ID 绑定到最后一条答复。
  会话用量同时显示缓存命中，缺少可计算样本时显示破折号。上下文有当次请求窗口时显示圆环和百分比，
  窗口缺失时显示实测输入量，展开可核对该次请求的记录。
  会话统计、用量、上下文占用的弹层共用一组打开状态，输入区和单轮读数使用统一口径。
  同一次运行的用量和总耗时显示在最后一条已确认答复。历史消息使用自己的时间戳，
  完成但缺少耗时的答复只显示完成状态，展开过程继续使用原来的披露控制。
- 关闭导航内容须退出 Tab 顺序和可访问树；rail 可见操作仍可聚焦。焦点仍在已隐藏内容时归还
  可见入口，不干扰已经移到外部的焦点。导航动画尊重 reduced-motion，不依赖 transitionend。
  关闭的临时弹层保持稳定回调与 Radix 子树；Tooltip 只订阅实际可见 icon 模式，避免开合时
  完整文件树重复渲染；呈现变化仍须在同次渲染关闭临时弹层，不丢业务草稿。
- 指标、模型卡片和列表搜索区按自身命名容器宽度排版，不按视口猜测中栏空间。
  几何检查使用既有节点的稳定 data-slot，保留实际中栏、占位、动画和列数断言。
- 功能页复用 AppPage 的单一标题和必要说明。需要聚合指标的页面使用 AppMetricPage，模型中心直接展示目录和搜索结果数。
  AppPage 提供共享的内容宽度、留白和标题操作，AppMetricPage 复用它。页面级操作靠标题，筛选和搜索靠列表。
  全局业务页共用一个内容页头。有层级时展示上级路径，当前页由正文标题标识。桌面左栏展示可打开的当前会话时直接从左栏切回。
  左栏收起、当前会话从列表隐藏或有草稿待续时，页头提供返回入口。空白草稿可从左栏新建。
  小于 768px 时，壳层把侧栏开关固定在左上角，把返回会话放在同一导航行；内容页头跟随页面滚动。
  从全局页返回时先展示会话，并保留原有草稿和已打开的资源。
  从插件详情返回列表时焦点回到原插件。手机上的任务表单使用全屏弹窗，表单正文独立滚动，保存和取消固定在底部。
  压缩间距时保留指标真实值、完整说明、标题动作与必要的能力和计费信息；使用语义色，不用额外透明度弱化正文。
- 长模型名的 flex/grid 父项必须可收缩；名称可省略并保留完整 title，状态徽标保持可见。
  空间不足时按内容换行，不能让较长的译文状态把名称挤成零宽。
  任务元数据、运行记录和操作也需按内容收缩与换行；同时检查卡片、内部标题区的 scrollWidth
  和状态/按钮边界，不能依靠外层 overflow-hidden 掩盖溢出。
- Composer 工具条按 DSH 密度分区。附件、Sandbox 和运行设置靠左，模型与发送操作靠右。
  会话与自动化共用模型选择器。模型目录按服务标识和归属分组，行内仅展示模型名，完整名称和来源通过标题与可访问名称保留。
  超过四个可选模型时支持搜索。键盘可在搜索框内浏览和选中，触屏打开时等待用户主动聚焦搜索框。
  会话模型档案声明可用推理等级时，选择器提供模型和档位两层菜单。`/model` 直接打开模型列表。
  档位与模型共用会话草稿和普通输入偏好。切换模型回到该模型的默认档位。Gateway 最新页
  投影独立于消息分页的输入偏好，较早的快照不能覆盖发送回执提供的 `canonical_seq`。
  冷打开会话时可先填写草稿，发送要求已恢复会话偏好或选用当前会话本地保存的设置。
  附件的引用操作复用当前输入的 `@` 选择器。斜杠指令使用当前可操作的会话动作，
  确认时按指令 ID 校验资格，失效后保留输入并标明不可用。队列恢复按 Gateway 返回的资格与当前队首执行。
  技能选择在草稿正文中保存名称和限定引用。输入框和用户消息将它显示为行内 `/名称`，
  编辑名称会解除该次选择，发送和恢复继续使用同一个正文表示。
  无待发送内容时，活跃运行的发送区展示停止键。
  窄容器的名称单行省略并保留完整 title。Sandbox 直接展示，
  能力和迭代选项放入具名设置入口并复用原状态和回调；窄容器设置可仅展示图标与可访问名称。
  同级槽位使用各自的 key 命名空间，不能与附件等外部传入节点的会话 key 冲突。
  禁用发送不能降低整组控件透明度；嵌套弹层继续遵守 Sheet 模态焦点与逐层 Escape。
  Sidebar 切换桌面、抽屉或全屏呈现时关闭临时子弹层，保留同一 Composer 与业务草稿，
  防止旧 Portal 跨父模态层存活而失去焦点或可访问性。
- 设置只有一个 Shell-owned Radix overlay；普通入口不导航、不触发 dirty guard，
  `/settings` 直链/刷新复用同一层，显式关闭 replace 到 `/chat`。业务 Link 必须等既有
  blocker 放行、location 真正提交才关闭；取消仍保留设置层和精确脏编辑器。General
  唯一承载原主题/语言 providers。模型提供商在设置的「模型」配置，个人和平台共用列表及
  行内编辑器，平台入口仅向管理员开放。模型中心和平台模型页可直接打开相应配置。
  添加方式各自保留草稿。获取模型后在独立弹窗按名称或 ID 筛选，批量选择只作用于筛选结果。
  获取目录只预览，确认选择将勾选、手工录入和所选套餐放回提供商草稿。保存提供商统一提交
  连接和模型；取消选择仅丢弃本次弹窗里的变更。同一路由的连接调整沿用原有模型，只有确认空选择才停用全部。
  推理等级随模型在同一选择弹窗配置，重新获取上游目录时保留已配置的等级。
  平台提供商展开后可编辑模型档案，已停用模型也可
  调整参数。图像生成从「添加模型提供商」进入独立配置，已有独立档案按实际记录展示和编辑。
  模型用量是平台只读报表。已有模型管理和密钥管理地址进入同一个设置弹窗。
  账户、模型目录和渠道继续走原路由与权限。抽屉先关闭再打开
  设置，关闭焦点归还稳定 Shell 入口；Select 的 Escape 先关内层。变更须跑
  check:settings-overlay、Workspace lifecycle、结构和图片引用 fencing 回归。
- 修改共享指标页或壳层后运行 check:workbench-layout 的开发/生产版本，以及
  check:admin-mobile、check:admin-editor、check:automation-runtime、check:toast；
  页面视觉另验中英文、明暗、320/390px 和桌面，生产截图使用实际构建字体。

## 系统管理页面设计约束

系统管理页面包括：

- `/system/model-usage`
- `/system/plans`
- `/system/users`

这组页面采用统一的单列管理页模板：

```text
页面标题区
指标区
工具条
主列表 / 表格
行内展开详情 / 折叠区 / 弹窗编辑
```

规则：

1. 不做左右分栏，不常驻右侧详情面板。
2. 主视图始终是列表或表格。
3. 轻量详情使用行内展开或折叠区。
4. 新增和编辑使用 `AppDialog`。
5. 危险操作使用 `confirm`。
6. 状态、空态、错误态、加载态继续使用 app 底座组件。
7. 页面级工具条、展开详情、折叠分组和字段网格如需抽象，应进入 `components/app`。

### 用户管理展示口径

用户管理页面向管理员排查账号、套餐、usage 和 quota 问题，主表应优先支持快速扫描，不把所有明细摊平到表格。

主表推荐列：

- 用户：展示昵称/邮箱，必要时只在详情里展示 user_id。
- 角色/状态：使用 `StatusBadge`。
- 套餐：展示生效套餐或默认 Free，直接进入套餐编辑。
- 本月用量：展示月度 usage 汇总或记录数量。
- Workspace：展示该用户拥有 workspace 的总存储占用和数量。
- 操作：编辑平台角色。

详情区使用行内展开或 `AppDialog`，按折叠分组展示：

- 账号信息：user_id、email、role、status、created_at、last_seen_at。
- 套餐信息：plan、assignment source、effective period、workspace/model/credit policy。
- Usage：本月 tokens、credits、requests、按模型拆分和趋势。
- Workspace：workspace 列表、storage、objects、files、versions、quota ratio、recalculated_at。
- 风险事件：后续可接入结构化 quota exceeded 日志和审计记录。

不要在用户管理主表中直接展开所有 workspace usage 明细；主表展示汇总，详情展示明细。

推荐后续底座组件：

- `AppListToolbar`
- `AppExpandablePanel`
- `AppDisclosureSection`
- `AppFieldGrid`

这些组件应先在系统管理页面验证，再推广到其他功能。

## 学习 DSH 的功能验收

每项功能从完整用户操作开始，固定两端实际运行版本、已启用的包和账号范围。在 DSH 与
Ineffable 中分别操作，沿前端组件、插件注册与撤回、工具调用、运行时、持久化、结果回传和
异常恢复逐段对照。记录不适用环节及理由，说明有意保留的差异。用同一任务的身份核对
刷新重连、跨标签页和切换账号后的表现，确认停用后入口、旧链接和在途请求都按权限处理。
最后用真实任务核对产物或外部效果。源码、截图、模拟接口和浏览器回归单列，缺失真实验证
时保留未验收状态。跨仓库证据与后端 `docs/DSH_FEATURE_ACCEPTANCE.md` 共用一份记录。

## 提交和验证

每个 phase 或清晰闭环的架构改动都应提交一个中文分点 commit。

提交格式示例：

```text
feat(frontend): 收敛页面依赖链路

- 删除只做 re-export 的 page barrel 文件，避免路由依赖无职责中转层
- 路由改为直接引用真实页面模块，保持 page 层依赖单向清晰
- 自动化页直接复用 components/app 底座组件
- 保留同目录业务 shared 作为真实共享工具
```

提交前必须运行：

```bash
npm run i18n:check
npm run lint
npm run build
```

目标状态：

- lint 0 errors
- lint 0 warnings
- build 通过

## 当前架构结论

前端底座已经完成 Phase 1-4 和后续精修：

- `components/workbench` 已删除。
- `src/pages/shared` 已删除，跨页面共享展示组件已迁入 `components/app`。
- `router` 不再依赖只做 re-export 的 page barrel。
- 页面和 feature 中不再直接解析 `instanceof Error`。
- `window.alert` / `window.confirm` 已由 ESLint 禁止。
- 通知、确认、错误归一化、资源态、表单、空态、错误态、状态标签、指标页组件都已进入 app 层。

后续新增前端功能应默认复用这些底座，而不是重新发明局部实现。

## 输入接纳与进度

普通输入、预输入、引导输入和工具回答都在原用户消息上展示 Gateway 批量投影的 input_progress，实时接纳事件与历史走同一 timeline reducer。发送成功不等于 Agent 已接纳，run 结束也不能反推接纳；同一 run 的旧 epoch/version 与滞后历史不能覆盖已确认接纳。引导输入发送时保留当前 assistant 展示边界，收到真实接纳事件后才结束前一段；所有异步提交与提升回调冻结 conversation 和请求 generation。

尚未消费的普通输入仍由后端持久排队。服务端 `queued_in_timeline` 投影为 true 的可启动队首，使用原 `message_id` 在对话中显示“已收到”；其余输入在待处理队列展示。投影不代表已创建 run 或 Agent 已接纳，不放宽模型历史与消费门禁。暂停或前序阻塞使消息回到可操作队列；后续队首具备条件后可进入气泡，不依赖本机发送时的空闲猜测或延迟定时器。

输入时间线 reducer 共用权威 input_progress 与 pending 快照的展示投影，覆盖 hydrate、历史分页、实时合并和缓存清理；cancelled 与不可展示的 queued 输入不得被迟到历史复活。队列通知只触发既有快照刷新，不依据通知正文或临时 ID 创建队列项。过期 admission revision/generation 的 queued 收据不能重新追加队列。浏览器回归覆盖空闲首条、连续排队、Stop/继续、刷新和接纳先于 HTTP 回执，全程保持单一气泡。

pending 接口中的 message_id/run_id 是清理旧 received/guided/无进度气泡的权威身份来源；待处理快照进入同一 reducer，并参与后续分页合并。已接纳消息和不同 successor 的消息不能被旧队列快照删除。队列刷新、删除和清空必须冻结会话与请求代次，取消操作使旧消息分页请求失效。

引导投递后、Agent 实际接纳前，用户气泡以半透明和等待图标显示；接纳回执恢复正常透明度，不等待模型首次吐字。半透明输入不得关闭前一段回答或增加错误的“正在思考”占位。后续回答按已接纳输入的 canonical message_seq 建立 run 内边界；Finalizer 批量回传中的 response_to_message_seq 必须路由回对应回答，不能全部写入最新 assistant。迟到 HTTP 回执只清理自己的 optimistic identity，禁止跨会话串写。

## 自动化配置

自动化保存模型、Workspace、Sandbox 和能力 mode/custom；编辑界面复用聊天的运行选择器，按明确 Workspace/Sandbox scope 读取同一个后端能力目录。不得从 localStorage 回填任务执行配置，也不得因目录缺失而静默更换已绑定模型或删减 custom 选择。
任务动作菜单提供唯一的编辑入口，展开规则显示已保存的模型和 Sandbox。启用的任务提供「立即运行」。

## Workspace 删除后的导航

- 删除成功统一发 `workspace-objects-changed`；当前编辑页判断精确对象或父目录范围后切换，侧栏不独立猜测下一文件。
- 直接访问或登录返回的 Workspace/文件无法读取时，停在原地址，只显示通用的资源未找到提示。文件读取的 403/404 不能作为删除成功的事实；已确认的删除才查询后继文件。凭证续期失败按服务端状态处理，资源错误不能清除登录态。
- Gateway `latest-file` 从仍存在的文件中按同目录优先、`updated_at` 与稳定 ID 倒序返回一个候选；空结果进入当前空间文件空状态，不跳到自动任务。
- 切换使用 replace 移除已删除地址；候选查询及文件加载都按路由和请求 generation 拒绝旧响应。未删除的其他文件不触发当前页导航。

## 管理端查看与编辑

- 套餐和用户列表的行内展开只读，修改集中在编辑窗口。模型权限按隐藏、仅在目录显示和可在会话使用三态编辑；模型卡片和套餐共用权限接口，只提交可见和可用字段。
- 用户列表显示 Gateway 返回的生效套餐，无生效分配时标注默认 Free。套餐和平台角色从各自入口编辑。
- 模型中心展示 Gateway 已授权查看的模型，会话和自动化选择器进一步筛选可用模型。确认权限写入后，丢弃该套餐未完成的旧权限读取。
  共享缓存失效以登录会话为准。页面退出只停止旧编辑器更新与后续提交。
- 引用密钥从关联的提供商或手工档案进入。Gateway 提供现有引用关系，保存前确认编辑来源和影响范围，部署密钥只读。
- 编辑必须等权威详情加载成功再允许保存，不用空值或首个套餐覆盖已有配置。多接口保存只提交差异，部分成功在窗口明确反馈；记录已确认结果，重试不得重复创建套餐或重复分配。
- 编辑加载和写入绑定登录 session 与窗口代次；保存期间冻结完整表单并禁止关闭和重复提交，失败保留原草稿，切换登录会话清除旧草稿并停止剩余写入。
- 非幂等创建/分配遇到断网、超时或服务端错误而无法确认结果时，锁定当前草稿的直接提交并要求关闭、刷新核对；不得把“未收到成功响应”当作“服务端未写入”。明确拒绝和已确认成功后的剩余操作才能按差异重试。
- 用户编辑基线只使用当前生效区间内且套餐仍启用、未归档的分配；权限读取按 session/plan 合并并发请求，编辑草稿与只读展开消费同一次读取结果。

## 管理页面移动端布局

- 用户、套餐、模型、密钥主表在窄屏仍复用同一组行与编辑入口；名称下展示状态，较宽容器才恢复独立状态列。不要强制 480px 主表宽度导致操作需要横向滚动。
- 展开内容使用可换行的长文本；检查内部 scrollWidth，不能仅靠页面无溢出来判断适配成功。
- 图标操作隐藏可见文字时必须保留 aria-label；弹窗正文滚动，标题、关闭和底部操作保持可达。
- 运行 `npm run check:admin-mobile` 验证中英文、320/390/768/1200px 与横屏尺寸，以及长名称、展开和编辑状态；行为仍由 `check:admin-editor` 覆盖。
- 趋势图回归必须包含实际时序数据与长模型名提示框，不能只测空态。固定高度的响应式折线图取消默认 aspect-video，并允许容器收缩；同时检查图表和 tooltip 的视口边界。

## 运行观察

运行详情入口位于带 run identity 的 assistant 操作区（包括无正文、失败和流式状态），复用 Sheet、DataState、Notice、Button、Badge；不建立另一套聊天 reducer。入口权限来自会话创建者套餐的 AgentEvolutionProjection.policy.allow_definition_recomposition，会话 requested 不控制用户查看。工具查询还需会话迭代有效。

面板按 conversation/run 和登录凭据隔离，切换会话关闭旧选择；HTTP 403/404 后不展示旧详情。观察页最多 40 条，request 内来源引用不当作 canonical message_seq。所有状态的可见面板每 10 秒只查 summary，有新记录提示刷新，不替换滚动位置；关闭或隐藏标签页暂停查询。正文从独立有界快照按需读取，清单展开不自动加载正文；input/wire/output/tools/compaction 共用同一授权 API，使用最小查看权益投影，不依赖迭代管理准入。创建者以外参与者的受限来源由服务端隐藏，403/404 清除正文和清单，切换分类/页码后旧响应不得覆盖新页。原文未记录、比较缺失、记录过期和未评价必须明确，不拿字节数假装 token、不把 dispatch 当作 provider 已接收。运行 npm run check:run-observations 验证中英文移动/桌面和迟到响应。

点击轨迹的上下文注入行，来源、快照和当次请求预览在同一详情区呈现。以记录 ID 关联来源，按 conversation、run、epoch、request、来源 ID 与位置核对快照，运行时更新使用显式 offset。概述按需读取一个来源，原始内容复用当前选中项，预览读取该次请求。工具目录按需查询同次准备记录，翻页由用户触发。正文禁止进入轨迹索引或回填历史，保留脱敏、过期、未记录与访问受限状态。运行 `node scripts/check-context-workbench-browser.mjs` 验证。

运行详情里的工具清单仅使用该次 prepared 记录的 tool_exposure。按服务端提供的名称、来源、定义字节和摘要展示，完整清单只与本页同一 run、执行批次和请求主体的上一轮完整清单比较。请求主体取 request_id 最后一个 `:model:` 前的完整前缀，轮次须连续。历史缺项、见不到上页或清单截断时不推算变化。工具目录查询结果按结构化匹配项展示，原始参数与回执可按需展开。参数生成结束、审批、实际派发与结果始终分别投影。同批先返回的调用按自身身份显示，不改变调用顺序。运行 npm run check:run-observations、npm run check:composer-settings、npm run check:chat-web-integration 及 node scripts/check-chat-process-lifecycle-browser.mjs 回归。

人工问题归属通过工具结果的 blocking_need.need_id 绑定到具体 occurrence，不能按可复用 protocolId 查找首个工具；live/restored 更新必须同步所属 segment。会话加载失败只在拥有 conversation/request generation 的请求层投影，过期异常不能清空当前会话或写入错误。

聊天压缩提示只由 `agent.compaction.*` 与最新消息页同水位的 `run_activities` 驱动，
进入既有 conversation run reducer。活动快照不得推进 transcript lastSeq，旧分页、
旧 epoch、旧会话响应及旧人机等待回放不得覆盖更新状态。终态结束提示；不把检查
压缩阈值当成实际压缩，不新增聊天气泡，不要求运行观察套餐权限。

对话与轨迹按同一输入锚点和 run 归属展示自动压缩，按 turn 与 execution_epoch 放在对应模型步骤前，
同一步按事件序号排列压缩和注入。步骤还没有输出时，记录位于下一可见步骤之前或本段末尾。
成功完成时压缩摘要在执行过程折叠后仍可打开。已停止时自动压缩随过程收起，定位到压缩记录时展开所属过程。手动压缩和归属不完整的压缩保留独立行。
运行 `npm run check:chat-web-runtime` 与 `node scripts/check-context-workbench-browser.mjs` 回归。

普通发送的 POST 只确认持久输入 receipt，不建立 assistant/run/stream 状态，也不占用 run 的 AbortController。
queued/consuming/consumed/cancelled/guided_injected 共用收据解析；会话 list/get、收据与 pending
摘要按 admission revision/generation 进入同一 run reducer。pending-only 会话仍由现有后台刷新
观察，Stop 可以暂停尚无 run 的队列，继续只释放原队列；实际 run 与终态仍由同一快照和 run SSE
接管。不得新增 successor 短轮询、自动重发 POST，或让旧 GET 覆盖新收据。运行
`npm run check:chat-admission` 验证真实 Sidebar 的接纳、Stop/继续、旧响应和 SSE 接管。

发送进度只属于当前提交操作；助手运行占位只读取 run reducer 接受的执行状态，不能从
POST 在途或 SSE 连接状态推断模型正在思考。queued 队首与 consuming/consumed 回执按正式
message identity 展示用户输入，历史慢返回不能吞掉已接收的气泡，也不能伪造 run。
发送 ACK 后沿用现有 fresh 读取屏障，不能加入发送前的首屏快照并覆盖该回执。
首次订阅、页面激活和自动补拉静默进行；HTTP SSE 建立由 controller 通知 connected，并
校验连接代次。连续恢复失败按会话/run/epoch 只通知一次，恢复成功结束该次失败周期。
不设置 composer 通用错误区；操作错误使用既有 toast，人工问题/审批错误归属原卡片，
持久任务状态归属对应 run，不能把同一失败复制到多个区域。
最新历史页的连续失败由当前读取投影统一提示，成功读取后结束失败周期；调用方不能再次
报告同一错误。已成功的停止/队列操作与后续读取分别结算，补拉失败不能冒充操作失败。

人工回答提交只改变局部提交态，不提前修改工具或 run 状态；失败后仍须补拉正式历史。
工具 block 使用稳定调用 occurrence identity，问题卡按 run/need 隔离，canonical 刷新
不得因随机 React key 清空答案草稿。新问题不得复用旧答案，迟到结果不能写入新选择。
`check:chat-browser` 包含延迟回执、首次连接、持续恢复失败与人工回答失败恢复回归。

## 普通会话与自动任务

- 所有会话共用新建、历史列表、编辑和收发，不展示每日 root、跨日禁发、交接等待或独立的整理编辑器。日期分组只是列表视图。
- Automation 创建/编辑复用同一表单与运行配置组件；创建可选择已有会话，或省略 conversation_id 由后端同事务创建并绑定普通会话，后续触发始终复用。前端不得先单独创建空会话。
- 保存期间锁定编辑和关闭，异步结果按窗口代次与登录身份隔离。创建响应不明时要求刷新核对，不能自动重试重复任务；保存成功后的列表刷新失败不伪装成写入失败。
- 跨会话任务结果仍走唯一 conversation timeline，来源文案是普通会话；历史读取不隐式订阅。

## 长会话渲染预算

- Sidebar 独占尾部跟随。只有 wheel、touch、键盘或滚动条的真实上翻意图暂停跟随，
  虚拟行测量与视口变化导致的 scrollTop 校正不能暂停或触发历史补拉；嵌套工具输出能
  消费的滚动和控件已处理的按键不算会话上翻。嵌套窗口启用时沿用共享滚动位置与真实
  scrollMargin。状态组件不随 token 重绘，折叠思考仅保留有界尾部预览，展开仍保留全文。
  `npm run check:chat-stream-layout` 验证真实 Sidebar 的 HTTP SSE、长历史、虚拟化阈值、
  移动/桌面尺寸、空闲布局稳定与 wheel/键盘/touch 跟随；真实手机与 provider 联调另验。
- 流式正文增高后的贴底校正在 ResizeObserver 本次绘制前同步完成，不在 observer 内
  再等 rAF，以免状态尾行先下移再回弹。高频数据合批可以发生在 DOM 更新前。正文
  绘制回归通过 CDP screencast 的实际 PNG 帧验收；rAF 早于 layout/RO，其几何采样
  不能代替最终绘制。相同尺寸与已贴底位置继续去重，用户离底时保持阅读位置。
- 点击「更早消息」时，如果返回的仍是当前收起的过程，就沿 Gateway 提供的游标逐页补读。
  每页进入同一个 timeline reducer。出现更早的轮次时定位到新输入，用户滚动后不抢回位置。
  单次点击最多 64 页，累计标称负载达到 32 MiB 或遇到超大组即停，已接收页可继续阅读。
  以提交后的实际展示行为准，挂靠上下文随所属行进入窗口，未折叠的新内容须停止续读。
  停止加载、失败、重新选择或替换历史窗口均不能越过未接收页。滚动预取与轨迹保持单页读取。
- 消息与大回复内部节点共用 `ChatRowWindow`，在既有 conversation scroller 内按稳定
  identity 测量、以正常文档流占位。分页负责加载，窗口负责挂载量；上翻不能持续保留全部
  DOM，不复制 timeline reducer。动态高度变化只由对应窗口补偿一次。
- 滚动快照保存外层 entry 与可见内层 node identity/偏移，先挂载再校准；恢复绑定当前
  会话组件，用户滚动取消恢复。活跃人工问题按 need identity 保持挂载，滚出视口不丢草稿。
  小列表与虚拟窗口使用稳定的 Provider/row 层级，跨阈值不重挂人工回答；pin 身份提取也
  校验声明式节点 payload，异常值继续由单节点 renderer fallback 隔离，不能令聊天整体崩溃。
  延迟 idle 通知必须读取当前 scrollTop；测量引擎尚未观察到新位置时，不得用旧位置补偿。
- `npm run check:chat-window` 用真实 Chrome 验证前插、动态尺寸、嵌套恢复与草稿，以及
  固定视口的 1,000/10,000 条普通/混合消息。每次分页后挂载 entry 不超过 80；三轮各
  20 个字符的输入下一帧 P95 中位数不超过 100 ms。夹具必须断言滚动区域和输入框都在
  视口内；React Profiler 的 actualDuration 是 render 工作，不是 DOM commit 或 paint。

团队空间归档/恢复/退出复用 Workspace 生命周期 API 与统一确认弹窗，菜单角色来自实际成员身份。
会话右栏「文件」列出可访问的空间。团队目录可筛选归档空间，打开文件或指定版本进入资源标签。
打开资源保持会话地址，支持下载与精确版本预览。归档仍占存储，
恢复不自动重启任务，Automation 用服务端 pause_reason 展示暂停原因。异步操作冻结登录身份与路由，
权限由后端最终裁决，不通过隐藏按钮替代。运行 npm run check:workspace-lifecycle 覆盖主交互。

## 工作台入口与交互连续性

- 左栏提供品牌与新会话入口、全局功能、会话浏览和设置/账号。个人及团队空间的文件树在当前会话右栏展开。渠道、模型目录、
  Agent Node、系统管理与账户保留原中央业务页和深链；团队生命周期属于团队菜单和目录。
  外观/语言和模型提供商都在唯一 Shell 设置层管理，账号菜单只给入口，
  不同时保留两套控件。普通设置开合不改 pathname/history；直链 /settings 协调同一层，关闭
  fallback /chat。从设置进入实际业务页须经原 dirty guard，取消保持 editor 与设置上下文。
- 位置导航只由顶部面包屑承担。资源页通过 AppHeaderContext 提供实际空间/路径，复用 Shell 的
  Breadcrumb renderer；正文不再复制空间标题、目录路径或“上一级”。操作归入原对象菜单。
- 普通聊天不选择或绑定单一 Workspace，Agent 的文件操作由真实 actor 的当前成员权限裁决。
  每次普通发送显式提交 `runtime_overrides.workspace={mode:"disabled"}`，覆盖旧全局默认；
  Composer 只保存模型/环境选择，不从旧 localStorage、历史输入或默认配置恢复 Workspace。
  附件上传默认个人空间，@ 保留完整空间/对象/版本身份并支持跨空间引用；附件存储目标不是工具权限范围。
- 浏览空间不影响聊天的模型/环境草稿。Sandbox 菜单使用用户有权资源的同一后端目录；
  图片工具与模型原生图片输出都由 Gateway 在无绑定时选择个人存储，不能因此重新限制文件工具。
  Automation/channel 的显式绑定与已有 run 恢复沿用持久化配置；引导输入沿用原 run，
  下次发送的模型/环境草稿只用于普通输入或引导转入排队，不覆盖当前执行。
- 原 run 的人工回答/审批只绑定其 run/need，不依赖当前浏览的 Workspace；权限和资源仍由
  服务端持久化输入裁决。普通会话的 Agent 管理链接固定 conversation 和用户作用域；显式团队管理链接仍保持其 Workspace。
- 已登录后台刷新不得卸载 Shell/编辑器/Composer。跨 await 的 UI 写回冻结 session、目标身份和
  页面代次；原对象写入可提交，迟到结果不得抢导航或覆盖新草稿。未保存导航使用保存/放弃/取消。
- 权限来自 Workspace `/access` 展示投影。403/404 清除资源缓存展示；临时读取失败可保留只读内容，
  写权限暂停直到重新确认。归档时保留本地草稿供导出；最后 owner 必须交接，归档状态需先恢复。
- 写入已成功后的内容/历史读取也必须处理撤权；成功写入不代表仍有读取权。所有错误清理同样冻结
  操作发起页面，迟到 A 的拒绝不能清 B 的正文和草稿。
- 创建成功、邀请创建、邮件投递、列表刷新分别结算。未知非幂等提交不得直接重发；先核实已有记录。
  一次性凭据丢失不可声称可找回，只能确认影响后重新轮换。低频管理链接放在对应模型/会话菜单。
- 自动任务状态变更未知时，刷新可按目标状态核对；无法自动确定的执行需用户核实再解除操作限制，
  核实不重发原请求。接收回执不得显示成已创建 run，不同渠道的未知轮换状态按连接身份独立保留。
- 运行 `check:workspace-lifecycle`、`check:workspace-delete`、`check:auth-isolation`、`check:api-resource`
  与相关 chat/automation/channels 门禁；mock HTTP 浏览器不代表真实 provider 或生产联调通过。

- 能力选择的乐观保存链只以服务端确认值推进 rollback baseline；连续失败不能回到失败草稿。
  成功、失败、历史补拉同时冻结 session/会话/页面代次与保存 revision；旧响应不得覆盖新页面，
  有待保存草稿时历史快照不得抢写。运行 `npm run check:capability-save` 验证真实浏览器保存链。

Workspace 文件动作按 Gateway 文本写入 MIME 合同区分能力（包括 application/yaml、application/x-yaml）；原始文件导出使用鉴权下载接口与 Blob；文本复制先校验并读取有界完整树，二进制后代在任何创建前拒绝，已发生的部分创建必须明确报告。工具驱动刷新只消费统一 `workspace_changes` 或授权 image references，不能识别旧 flat 名称或猜 stdout。

沙箱预览票据请求沿用 body 读取后的 session 校验；同 session/exposure 只合并在途请求。页面卸载、换目标或身份变化撤销旧 continuation 的导航权，不能把“请求成功”视为仍有权操作当前页面。

- 可展示队首与 canonical 气泡的交接必须完整：只有气泡实际存在后才隐藏原队列项。
  pending 快照先后于历史读取均应收敛；若快照确认队首可见但气泡缺失，通过既有 fresh
  历史读取做一次有界补拉，保留会话/视图代次，不增加定时器或按正文猜测匹配。
  气泡的展示位置和输入进度标签使用同一份已接纳 pending 投影。

认证首轮 hydration 必须成功应用当前 session 的会话列表后才可挂载 Composer；请求结束或失败不等于初始化完成。初次失败进入已有 loading/online/定时重试，初始化后的刷新失败保留 Shell 与草稿。旧 generation、旧列表请求不得结算新初始化；显式选择使首轮列表失效时，仅按当前选择有界重读一次。
