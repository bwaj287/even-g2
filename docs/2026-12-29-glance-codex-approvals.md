# Glance 眼镜提醒与单次确认可行性

2026-12-29 · 设计基线为 Glance `bf8f497`。下面保留最初的可行性评估。首版已实现前台审批，安装和限制见 [README](../README.md#在眼镜上确认-codex-权限)。

### 首版验收记录

在 Windows 上，使用安装版 Hook、临时 CODEX_HOME、回环 HTTPS 和 Even Hub Simulator 0.7.3。模型由本机固定响应模拟，仅生成一次 `Get-Date`，其余由真实 Codex CLI 和模拟器 WebView 运行。模拟器仅该测试进程使用临时测试证书公钥，不改变手机和系统信任。临时会话中单独信任测试 Hook，实际项目须由使用者审阅信任。

| 镜腿输入模拟 | 验证结果 |
| --- | --- |
| 单击、下滑、单击、等待、单击 | 原请求获准一次，命令退出码 0 |
| 单击、上滑、单击、等待、单击 | Codex 报告权限 Hook 拒绝，命令未执行 |
| 单击、单击 | 交回 Codex。非交互式 exec 无人应答时拒绝，未验证 Desktop 弹窗 |

![Even 官方模拟器中的单次允许复核页](g2-approval-simulator.png)

独立盲测发现双击先发单击、断线保留复核、旧画面和未知 SDK 事件可能造成误批。修复后通过 29 个手势和生命周期场景、22 种 SDK 事件以及 HTTPS 并发和过期复测。手机 WebView 证书信任、物理 G2 手势及 Desktop 审批仍需实测。

## 设计与实际接入

首版保留现有 Codex 首页和 Stream Deck 入口，已在隔离会话验证 **Glance 前台收到单次权限请求，再把眼镜选择传回原请求**。实际接入使用项目级 Hook 和 HTTPS，未引入 T3 Code 或通用 MCP 服务。

| 用户看到的情况 | 数据来源与能力 | 首版处理 |
| --- | --- | --- |
| 将要请求工具权限 | 已受信的同步 [PermissionRequest Hook](https://developers.openai.com/codex/hooks/#permissionrequest) 可以在正常审批提示前返回允许、拒绝或不作决定 | 仅对能完整核对、范围明确的单次请求展示操作。未收到决定则交还 Codex |
| 电脑已经弹出审批框 | 现有 Windows 通知日志只有会话与时间，缺少能答复的原始请求 | 仅提醒。Hook 已交还的请求不得再从眼镜批准 |
| Agent 询问选项或文字 | [App Server](https://developers.openai.com/codex/app-server/#approvals) 的 `item/tool/requestUserInput` 需要持有原始 RPC 的客户端按问题 ID 回答。尚未验证 Desktop 异步问答与它等价 | 现有桌面会话只提示待回复。以后可对由 Glance 接入的受控会话试验选择题 |
| 普通聊天问句 | 没有可验证的请求标识或允许的选项 | 不自动推断，不发“同意” |

当会话使用 `never` 审批策略时，命令通常不产生审批事件。会话覆盖设置、管理策略和工具自身的确认机制需分别验证。不要为测试切换全机策略。新增或变更的非托管 Hook 需要用户审阅并信任。

## 三个项目分别借鉴什么

| 源码快照 | 可借鉴的实现 | 在 Glance 中的边界 |
| --- | --- | --- |
| Thread Lens [交互](https://github.com/astorrer/threadlens/blob/f83f09454728cf653fd8a84f4c3181031ebe47a9/src/glasses/controller.ts#L1078-L1111) · [回传](https://github.com/astorrer/threadlens/blob/f83f09454728cf653fd8a84f4c3181031ebe47a9/src/t3/send.ts) | 固定正在查看的请求，限时再次确认，精确区分单次与整场允许。按线程和请求 ID 回传 | 回传依赖 T3 的 `runtime-request.respond`。复用交互思路，保留自己的 Codex 接口 |
| g2-hub [消息和结果](https://github.com/wpereira22/g2-hub/blob/d02cdac3d9a0adfd727ee71f87815586be61270a/bridge/canvas/deliver.mjs) | `canvas_message` 带选项，`canvas_app_result` 按 ID 取结果 | 适合多 Agent 消息队列。普通 Agent 发的卡片不能伪装成系统审批，MCP 工具不能替用户确认 |
| Even Dashboard [只读接口](https://github.com/love449/ha-even-dashboard/blob/f95364d1f37228c56555b19bac801f14b1372343/custom_components/even_dashboard/__init__.py#L53-L83) | 后端生成适合眼镜的短文本，单独的只读凭据 | 复用 Glance 现有 HA 数据，不必装另一套 HA 集成。桌面只给出运行数、待办数、环境摘要及更新时间 |

## 前台与后台分工

- **前台已实现**。现有进度页每 2 秒查询只读状态。独立的本机服务接收同步 Hook，已配对的前台插件每 850 毫秒通过 HTTPS 查询请求。没有在线客户端时立即交回 Codex，单个请求最多等待 45 秒。以下桌面组件和后台通知仍属设计方案。
- **桌面**。[Widget](https://hub.evenrealities.com/docs/build/widgets) 可以展开查看，不支持自定义点击。推荐显示“2 项待确认 · 3 运行中”及最后同步时间。失联时显示数据已过期。
- **后台**。[通知](https://hub.evenrealities.com/docs/build/notifications) 需要已安装的 Widget 包、Even App 2.5.0+、最低 SDK 0.0.16+ 和通知权限。手机 App 需保持运行，通知独立 POST 轮询，最短间隔 60 秒，失败会退避。二维码预览不轮询。眼镜运行任一插件时不会接收该通知。手机锁屏和重启需[单独测试](https://hub.evenrealities.com/docs/build/background-lifecycle)。
- **不要让命令等后台通知**。只为仍待处理的事项排队，已处理即撤销。通知只发待办数，收到 `receivedIds` 仅用于去重，不代表已读或授权。`X-EvenHub-Recipient-Id` 仅用于路由，不能当登录凭据。
- **打包**。当前 `app.json` 最低 SDK 为 0.0.11，未声明网络权限。`src/main.ts` 在没有本机标记时进入演示模式。安装版要增加已配对模式、固定 HTTPS 服务域名白名单和 Widget 文件。现有 HTTP 扫码链接 30 分钟过期，本机启动器服务也会闲置退出。保留扫码预览只读，不在现有 `agents.json` 里增加命令、正文或审批令牌。

## 多个 Agent 同时请求时

在基线版本的 Node 模拟中，交换两个任务的顺序会改变 `Reminders.current`，一次暂缓会静音同一任务的全部提醒。延迟模拟桥的 `textContainerUpgrade` 后，旧画面 A 仍显示时，点击回调已可读取新状态 B。因此首版为审批单独维护队列和复核状态。

1. 原始 Hook 调用在本机生成唯一随机 ID，绑定主机、会话、轮次、具体操作和失效时间。不能用任务名、列表下标或显示用短编号作决定。
2. `scripts/approvals.mjs` 按请求排队，`src/approval.ts` 仅展示队首请求。新请求、取消、断线、前后台切换都不能把旧手势转给下一项。
3. `src/glasses.ts` 在画面更新期间禁用决定。渲染成功、请求仍有效后才允许操作。`src/main.ts` 单击看详情，默认停在“电脑处理”，滑到“仅允许这一次”或“拒绝”，单击进入复核，看到同一请求的复核页后再单击提交。双击保留退出。避免把连续双击识别为两次允许。
4. 展示电脑、项目、操作、目标和申请的权限。信息无法完整展示、含秘密、涉及删除、对外发送、扩大权限或永久授权时仅提醒。不要用模型摘要代替真实操作。
5. 使用私网 HTTPS 和独立可撤销的配对凭据。仅接受绑定原请求的单次决定，服务端原子消费。超时、断线、退出、进程重启或请求撤销就失效。Hook 未决定时交回 Codex，迟到点击一律无效。提交后先显示“已提交”，有后续事件才能显示执行结果。

## 验证顺序

1. 独立测试会话产生一个无副作用、确实会请求权限的操作。先让 Hook 仅记录是否触发并不作决定，确认原审批框正常出现。若实际 Desktop 不触发，停止此路径，改用由 Glance 持有原始 App Server 请求的独立会话验证，已有会话继续只读。
2. 用模拟眼镜分别测试允许一次、拒绝、重复点击、断线、过期、两条同名请求乱序和屏幕更新失败。核对决定只能送达原调用一次，桌面接管后不能补批。
3. 使用已安装私测包在 G2 检查前台、手机锁屏、切到其他插件、断开蓝牙、通知关闭和重新连接。分别记录服务收到请求、眼镜实际显示、用户手势和 Codex 恢复执行。

设计评估阶段完成源码与协议检查、原有 9 项相关测试及模拟事件检查。后续实施结果见文首。
