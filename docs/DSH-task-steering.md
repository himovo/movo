# Movo 任务执行中引导 · 开发方案与清单

**进度**　18 项已实施并完成本地分项验证。整库仍有基线失败，生产放行待验证。

**决策**　沿用 DSH 0.3.0-rc.2 原生 Inbox。Movo 只给当前任务增加控制入口，复用原 Session、Runner、事件流、权限、预算与结算。普通发送的忙碌拒绝、停止、审批和恢复流程保持原语义。禁止修改 DSH、另开模型循环、隐藏原生 Turn 或自动转发为下一轮。

## P0 实测

在仓库根目录用 Node 24.22.3 执行 `node docs/qa/steering-p0.mjs`。需已安装 Host 锁定依赖。[探针](qa/steering-p0.mjs)只在测试进程内暴露 Movo Host 句柄，运行真实 Code 预设、Agent Loop、Inbox、工具与 Session 存储。模型由本机 HTTP 固定响应替代，检查实际出站请求。强杀仅针对临时目录中的测试子进程。

| 场景（12/12 断言通过） | 观察结果与约束 |
|---|---|
| control / idle | 普通输入 1 轮 1 请求。空闲 inject 留队不唤醒，steer 开新轮。必须先校验任务。 |
| edit / batch / tail | 替换、撤回后只读到新版本，领取后移除失败。三条按序同批读入。收尾钩子注入仍为 1 轮 2 请求。 |
| reject / raw / error | 拒绝后已领取项消失。前置异常退回 next-turn 1 条，未自动开新轮。同步 remove 报重入，微任务移除成功。 |
| cancel / restart | 取消后故意注入留下 1 条。领取后、step/start 前 SIGKILL，恢复见退回项，定向移除后新请求无旧文本。 |
| leak / edit | 提前写入的文件名在撤回后仍可见。领取时更新引用，下一请求可见。只测了元数据，尚未验证文件隔离。 |
| wait | 真实 wait_agent 收到输入提前返回 timedOut=false，主任务继续。没有自动取消子任务的保证。 |

现有 Host 基线 18/18 通过（live-assistant-stream、runtime-turn-context、session-cancellation、official-code-enterprise-e2e）。P0 通过表示复现预期行为，含风险反例。产品链路与故障组合的验证结果见末尾。

## 统一契约

- Web → Chat API 或 Electron 主进程 → 持有 Agent 的 Movo Host → 原有事件流 → V3。服务端路由 `/chat/messages/{message_id}/steering`，Host 路由 `/v1/runtimes/{rid}/sessions/{sid}/steering`。POST 创建，PATCH/DELETE 追加 `/{steering_id}`。IPC 同构。旧客户端无绑定时关闭入口。
- 请求带 request_id、目标 run_id（现有 Assistant 消息 ID）、运行代次，修改带 expected_revision。内容含 text、图片、文档/目录资源 ID、@引用 ID，可指定 approval_action_id。由可信端解析资源、绑定原生 turn，拒绝客户端路径、权限、模型或 Skill 配置。命令不执行。
- 返回 steering_id、revision、phase、独立审批结果。202 仅表示排队。403/404 沿用可见性规则，409 返回任务已变更、版本冲突或已领取，413/429 表示配额或频率限制。超时按原 request_id 查结果，不盲重投。
- queued 可编辑/撤回 → claimed 锁定 → incorporated 仅认匹配版本的 user/message。另有 withdrawn、discarded、failed。结果不明标 unknown 待核对。加入上下文不保证遵从，也不能中断已执行操作。

## 七项修订与开发清单（按序实施）

路径相对 services/chat-api。Host 指 dsh/runtime-host/src，业务指 app/dsh_runtime。各自新增 steering/ 小模块，现有大文件只接线。

**1　任务边界与清理**
- [x] 01　 Host gate 在普通 send 前登记 run、代次和首条消息 ID，真实 turn/start 绑定并核对首条领取。准备、压缩、插件命令、停止、终态、浏览器接管拒绝。cancel 入口先关门。任何异步准入后同步复核身份、状态、限额，再 inject 用户来源消息。
- [x] 02　 turn/end 同步关门，先向 EventJournal 结算未生效项，再发布终态。微任务按原 Agent、代次和消息 ID 清两队列。resume 后、下一次普通准入前再次核对。失败隔离受影响 Session 并告警，定向重清并确认无残留后恢复普通发送。禁止全清 Inbox、phantomTurn 过滤及回调内重入。

**2　多模态与版本**
- [x] 03　 按引导及版本私有暂存，入队前完成扫描、所有权、目录防穿越、知识授权和图片能力检查。视觉走 admitPromptContent，非视觉走已有工具。复用 personal_inputs、image_input、reference_prompt、桌面 code_attachments，保持原有文件跟踪基线。
- [x] 04　 服务端容器入队只计算版本路径，领取时复用 personal_inputs 下载、复核权限、整组发布。保留原消息 ID，按版本合成原 TurnContext。需异步授权时在可等待的步骤钩子完成，失败阻止该版本进入请求。拒绝、替换、撤回、终止回收未生效版本。验证旧文件对工具不可见，处理现有附件截取 20 项限制，禁止静默丢项。

**3　幂等与并发**
- [x] 05　 Host 按 Session 串行提交，持久记录租户、运行代次、request_id、操作摘要、版本及历次 kernel ID。先登记 prepared 和新旧 ID 映射，再同步 inject / inbox.replace / remove，按 splice 和 user/message 确认。区分替换、取消、领取和异常退回。
- [x] 06　 同键同内容返回原结果，异内容拒绝。版本条件更新，领取抢先则拒绝编辑。重启用原生日志核对未决操作，证据不足保留 unknown。覆盖写意图、写 Inbox、回执前三个断电点。

**4　审批与等待**
- [x] 07　 默认只排队。联合按钮明确展示指定审批，逐项校验主体、任务、操作权和 pending，入队成功后按 ID 条件拒绝，分别审计和回传。并发批准时提示可能已执行，仅重试未完成部分，禁止批量拒绝。
- [x] 08　 企业和桌面审批分别适配。ask_user_question 保留独立回答。wait_agent 使用原生唤醒。浏览器接管走现有恢复。

**5　事件、恢复与记忆**
- [x] 09　 Host 统一生成事件，Runner / 桌面投影单写。V3 item_kind=steering，稳定 item_id，started/updated/completed/failed 携带 phase。session_live 显式白名单。executionStore 不按 run.completed 推断生效。
- [x] 10　 用运行代次、引导 ID、版本、转换和原生 seq 去重。resume 清理后重新读取持久事件再折叠，不复用旧快照。游标无法对齐则重新拉快照。实时、ingest_once、桌面 NativeTurnProjection 统一答案缓冲和事件顺序。
- [x] 11　 仅发起人可恢复最新草稿，桌面增量写入在原消息中单独保存。共享流隐藏未生效正文。终态从事件归档已生效版本至 Assistant.steerings，不加聊天行。memory/evidence 保留发言人及原文证据，continuation 按序作历史参考。编辑旧版、撤回项不得进入记忆或公共历史正文。

**6　权限与路由**
- [x] 12　 Chat API 新增独立路由，校验租户、有效成员、active_run 存在且发起人及消息 ID 匹配、active_turn 正运行。提交和编辑执行 TopicAdmission。共享成员只读，附件预览、下载及知识引用单独鉴权。撤权后阻止后续发布。
- [x] 13　 跨 Worker 仅 discover + attach 已运行实例，验证子进程与容器转发。Electron Code / Native 共用 IPC 校验账号代次、设备、工作区、投影任务及企业准入，禁止远程误控本地任务。

**7　交付收敛**
- [x] 14　 权威结果关联来源与版本。仅显式替代时失效。presented_output_selection 与 personal_output_delivery 共用产物清单，按产物 ID 标记替代，目录兜底也排除旧版。新增保留并列，含糊时保留并询问。禁止自动删除用户文件。验证最终答案、下载与回放一致。

## 客户端与发布

- [x] 15　 apps/user-web 新增独立输入控制器和时间线卡片，中英文资源。支持粘贴、拖放、目录、@、版本编辑、撤回、审批联动。复用单一主按钮，运行中空输入显示加载和停止，有内容时切换为发送，提交成功后恢复。Enter 提交，兼容输入法。按账号、会话、任务保存草稿，结束或冲突保留待确认，不自动普发。
- [x] 16　 建议默认排队 10、单轮累计 50，独立限频。普通输入及引导共享 256 MiB 个人空间额度，原子预留，重试不重复扣费。重试默认回填原文和已生效引导供编辑，重验引用，不继承审批。无引导维持原行为。
- [x] 17　 上线门槛（本地自动化验证，环境边界见下）：分别测试服务端、共享、隔离池、桌面双运行时。覆盖上述反例、撤权、双端竞争、附件泄漏、崩溃重放、旧客户端和开关关闭。每个正常引导任务仅 1 个原生 Turn、1 个执行者、1 对消息、1 次结算。无跨轮残留、重复计费或预算重置。
- [x] 18　 全能力同一契约，默认关闭，按端和能力灰度。监控意外 Turn、残留、重复、未决、交付冲突。异常关闭新增准入，继续清理、核对和历史渲染。普通任务无引导时不得新增持久写入或更改投影结果。

## 实施验收

| 清单 | 复核入口 |
|---|---|
| 01–06 | Host 的 steering-runtime、steering-gate 测试覆盖真实 Code、图片、目录、版本、撤权、恢复、清理及故障窗口。 |
| 07–08 | 审批身份与竞争测试、桌面单项审批、P0 的 wait_agent、现有问答及取消回归。 |
| 09–11 | Host 重启重放、MongoDB 去重、V3 顺序、历史、记忆与 continuation。 |
| 12–13 | test_steering_api、test_steering_authorization、steering-isolation 与桌面 scripts/steering-smoke.mjs。 |
| 14–16 | test_steering_delivery、桌面产物回放、Web test:steering、挂载输入法与草稿交互、Host 配额测试。 |
| 17–18 | 跨 Worker 实测一轮一次发送、两条消息、一次上下文用量采集、一次终态更新。使用本地受控模型。真实计费与生产容器环境另验。 |

### 启用及回退

默认关闭。Chat API 与需启用的 Electron 进程设置 `MOVO_DSH_STEERING=1`。可分别设置同前缀的 `_DESKTOP`、`_SHARED`、`_FILES`、`_APPROVAL` 为 0。更新环境后重启对应进程。先升级 Host，再升级 API 和客户端。异常时关闭新增准入，保留新版本用于清理、查询和历史回放。观察 `movo.steering.*` 日志的意外轮次、残留、重复请求和未决记录。只核对原请求，禁止自动转成新轮。

开启时，恢复轮询从首批起缓冲未决答案及后续事件，游标只推进到已写入事件。关闭时沿用原读取路径。全拒绝且仅余运行时提醒时跳过空步骤。

### 本次回归记录

- Host 240 通过，1 跳过。Electron 216 通过，1 跳过，另有 Code 和 Native 真实循环冒烟 2 通过。Web 26 组脚本、挂载交互、类型检查、生产构建通过。
- Chat API 运行时与记忆 793 项，首轮 788 通过。4 个启动超时单独复跑通过。孤立任务恢复兼容性修复后，包含原失败用例的 13 项通过，另有工具授权、交付和恢复 21 项通过。
- Chat API 其余测试含部分记忆用例，806 通过，1 跳过，22 失败或超时，99 个模块收集错误。相同用例及模块在原始版本也失败、超时或无法收集。各组有交集，不合计。
- 17 的范围为真实子进程、容器转发器接真实 Host（租约管理器模拟）、MongoDB、FastAPI、真实 Runner 和本地模型响应。验证了单次终态和用量采集，未验证生产 Docker、多设备真机、外部模型账单或 Windows 限定流程。上线前须在目标环境复核。
- 评审修复后定向回归通过。Host 13 项，Electron 16 项，Web 插话脚本和类型检查，Chat API 98 项。调整附件发布前授权时点后另复跑 10 项，覆盖下载失败和撤权，数量与前述重叠。附件存储使用模拟 OSS 和本地临时目录。
- 模型断流验证使用真实 Host 和本地 HTTP 上游。第 22 步在正文和工具参数到达前断流，DSH 用相同消息重试并完成，前 21 次工具调用未重放。Movo 仅映射可重试的断流和超时为 TRANSPORT、TIMEOUT，沿用 DSH 默认最多 5 次重试。已有正文或工具片段时不自动重放。网关保留原有空响应处理。
