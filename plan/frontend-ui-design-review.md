# 前端视觉审查与整改

基线为 `6858bd6`。沿用 [Ineffable 工作台规范](../AGENTS.md#工作台布局与页面密度)和
[DSH 整页审查方法](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6/docs/ui-design-review-cases.zh.md)。
逐页检查阅读顺序、文字与控件轴线、分组、字号与行高、图标与点击区、窄屏收缩，以及焦点和状态。
先核对同用途控件，按显示问题的归属修正共享组件或页面。

## 覆盖与验收

入口以 [当前路由](../src/routes/router.tsx) 为准。旧入口的重定向归入目标页面的验证。
浏览器审查使用真实前端和本地 Gateway 响应样本。共享界面在桌面、320 和 390 px、
中英文及明暗主题中检查。各页面的状态和运行环境写入本表的验收记录。

| 范围 | 入口与场景 | 重点 | 自动验证 | 验收记录 |
| --- | --- | --- | --- | --- |
| 公共控件 | 功能页头、列表工具栏、表单、弹窗、菜单与反馈 | 同用途尺寸、文字对齐、焦点与触控范围 | `check:workbench-layout`、`check:admin-mobile`、`check:toast` | 页头、弹窗、搜索和长选项复查通过 |
| 会话工作台 | `/chat/new`、`/chat/:conversationId`、轨迹、会话面板、输入和左栏 | 分组、长名称、输入布局、悬停和选中 | `check:session-sidebar`、`check:chat-browser`、`check:composer-settings`、`check:run-observations` | 原位搜索、草稿、轨迹与中英文布局通过 |
| 文件与环境 | 右栏文件、预览、编辑、版本、终端与 `/sandbox-preview/:exposureId` | 资源工具栏、路径与窄栏操作 | `check:resource-toolbar`、`check:workspace-lifecycle`、`check:code-preview`、终端回归 | 300 px 文件栏、预览状态和终端通过 |
| 设置与功能页 | `/settings`、`/plugins` 及详情、`/automation`、`/account`、`/channels`、`/agent-nodes` | 页头次要动作、列表、设置项和移动端返回 | `check:settings-overlay`、`check:builtin-plugins`、`check:automation-runtime`、`check:channels` | 三种视口的页面、渠道弹窗和设置分区通过 |
| 团队与模型 | `/team-spaces`、创建、成员、`/notifications`、邀请接受、`/models` | 筛选和成员列表、模型卡片、空态与表单 | `check:workspace-lifecycle`、`check:model-services`、生产页面复查 | 成员操作、邀请、模型搜索与长名称通过 |
| 系统管理 | 套餐、用户、模型用量、平台模型与密钥设置 | 搜索、表格、用量、编辑弹窗 | `check:admin-mobile`、`check:admin-editor`、`check:settings-overlay` | 管理路由、窄屏编辑和平台设置通过 |
| 公开入口 | 登录、注册、路由异常 | 表单层级、阅读宽度与反馈 | `check:auth-isolation`、`check:password-change`、`check:chunk-recovery` | 生产构建的认证页和模块加载失败恢复提示通过 |

- [x] 取得页面基线并记录可复现的差异。
- [x] 完成共享控件与其实际使用页的整改。
- [x] 完成各功能页、会话、资源和公开入口的复查与整改。
- [x] 用最终构建重验受影响界面，记录代码、截图和运行范围。

## 基线发现

- 1440 px 英文左栏已有空余，目录标题仍受上游 45% 宽度约束裁切。
- 插件和自动任务的桌面刷新均高 32 px。插件的文字与图标均为 13 px，自动任务分别为 14 和 16 px。
  消息渠道只显示 16 px 图标，手机刷新为 38×32 px。
- 390 px 英文下，消息渠道说明与操作同列，说明占五行且空态重复同一段文字。
  模型中心说明同样被压窄，搜索和模型卡片被额外的外框整体缩进。
- 团队目录按钮默认居中。成员表使用 480 px 最小宽度，手机看不到右侧操作。
  账户资料重复展示邮箱、角色，窄屏会截断邮箱及工作空间类型。
- 设置和部分业务弹窗的关闭区为 28 px。Sandbox 预览失败时仍显示等待图形与等待标题。
- 部分下拉框硬裁切长名称。规则文件路径与操作挤在同一行时会逐字换行。

## 版面复核

2026-12-02 在本机 Chromium 打开生产构建，检查 29 类页面或状态的 87 个视口场景。
主矩阵为 1440 和 390 px 的英文浅色，以及 320 px 的中文深色。
工作台与设置的专项回归补充中英文浅色、深色组合。所有场景的页面容器均无横向溢出。

| 样本 | 基线 | 整改后 |
| --- | --- | --- |
| 1440 px 英文左栏目录标题 | 115 px，末尾裁切 | 126 px，全名可见 |
| 1440 px 桌面次要刷新操作 | 各页文字、图标比例不同 | 样本均为 32 px 高，13 px 文字和 13 px 图标 |
| 390 px 英文渠道说明 | 五行，空态重复 | 358 px 全宽，两行 |
| 320 px 团队成员表 | 最小宽度 480 px，操作在屏外 | 表格与容器同为 252 px，角色和移除操作可见 |
| 390 px 渠道弹窗关闭 | 28×28 px | 44×44 px |
| Agent Nodes 会话选择 | 长标题硬裁切 | 显示省略号并在标题提示中保留全名 |
| Sandbox 预览 | 失败后仍显示等待 | 等待、无效地址、可重试失败各有独立状态 |

## 自动验证记录

工作台回归首轮在文件生命周期用例重新打开资源时超时。基线版单独重跑通过。
控制生产构建的工作台模块延迟加载后，复现了旧测试在已恢复右栏时仍等待打开按钮的情况。
共享测试现在等待可见的右栏或按钮，再继续原有操作。文件生命周期和工作区导航用例重跑通过。

- `check:conversation-workbench` 的 59 项检查分两段通过。修复测试等待后从失败项继续，并复跑资源工具栏和工作台开发、生产布局。
- 补充通过 `check:builtin-plugins`、`check:model-services` 和 `node scripts/check-sandbox-terminal-browser.mjs`。
- 国际化、静态检查与生产构建通过。静态检查报告轨迹栏既有的 TanStack Virtual 编译器警告，构建报告既有的依赖注解和分块提醒。
- 验收使用本地 Chromium 和模拟的 Gateway、Sandbox 响应。生产截图使用 Vite 构建产物。
