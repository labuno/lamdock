# AGY-001-04 接入现有账号卡片

- **Todo ID**: AGY-001-04
- **Execution Map**: [execution-map.json](execution-map.json)
- **Todo maturity**: DECOMPOSED
- **Task detail format**: v1
- **Source baseline**: [开发设计](../../AGY-001-antigravity-app-account-plan.md) SHA-256 `302e6eb0c4f61e9aabb1480f526c28a650b1a2fc03bbe2ba780b4c7eaf60bf1f`

## Outcome

沿用现有卡片，添加账号操作和切换后的当前额度刷新。

## Contract

- **Requirements**: `REQ-01`、`REQ-02`、`REQ-03`、`REQ-06`、`REQ-08`、`REQ-09`、`REQ-12`、`REQ-13`、`REQ-16`
- **Produces**: `artifact:agy-card-wiring`
- **Gates**: `cd apps/desktop && npm test` · `cd apps/desktop && npm run build` · [双账号实机验收](AGY-001-03-app-switch.md#macos-实机验证步骤)

## Tasks

- [ ] `T01` 接入后台操作
  - **Test and RED**: 前端先验证真实账号列表、显式保存、手动点击、等待及失败、缓存清理和 Codex 既有回归。
  - **Execution logic**: 提供列表、保存当前会话、发起及取消浏览器授权、切换。切换结果先发布待核验并清理当前额度，再走现有读数。读数缺失时显示暂不可用。
  - **Files and responsibilities**: 复用现有 routes/views.tsx、托盘和 use-antigravity-quota，API 层增加调用。
  - **Verification**: 前端测试及构建通过后，安装版复查既有布局与真实切号。
  - **Artifact handoff**: 交付当前 UI 内的手动切换和额度衔接。

## Tests

- 前端测试及构建通过后，安装版复查既有布局与真实切号。

## Done

- [ ] 通过本节点 Gate 并记录证据。

## STOP conditions

真实身份或会话无法验证时保留未交付状态。

## 顶部添加入口

- [x] 在现有 Add Account 弹窗提供 Antigravity Account，调用保存当前会话命令并显示实际返回的邮箱。录入入口可先连通，以便实机准备 A、B。
  - 输入为用户已在官方 Agents App 登录的本机账号。失败后保留弹窗并显示原因，允许重试。
  - 先测试顶部选择、无隐式保存、保存成功、重复提交和失败重试。验证现有 Codex/External API 流程。
- 入口验证：新增三项测试在缺少入口或 API 调用时失败，接入后主窗口、托盘、额度 hook 和 API 的 141 项相关测试通过。前端构建及相关文件 ESLint 通过。

### 从 Add Account 发起浏览器授权

本机实测：默认环境下 `agy acp` 的 `authenticate(oauth-personal)` 沿用已有登录，单独设置 `--gemini-dir` 结果相同。为 ACP 子进程设置临时 `HOME` 后，成功请求打开 Google 授权页。官方 `agy acp --login` 也能发起新授权，但需要粘贴授权码。测试在提交授权前结束。[Google 官方 ACP 认证文档](https://antigravity.google/docs/ide/extensions/acp/)

首次浏览器实测显示 HTTP 400。随后在无浏览器登录状态的 HTTP 请求中，ACP 和终端模式生成的新 Google 授权请求均返回 HTTP 200 并到达 Google 登录页。ACP 使用本地回调，终端模式使用 Google 官方站点回调。HTTP 探测只验证授权页可达。

使用用户指定的现有 Chrome Profile 后，ACP 实际收到成功回调，并在临时目录生成 `antigravity-oauth-token`。Agents 本地记录的身份和共享钥匙串条目元数据与启动前一致。授权身份未核实，临时文件在验证结束时删除。实测期间出现 macOS 的「Reset To Defaults」弹窗，验证要求取消该操作；发布前要找到无需触发重置提示的方式。

- [x] 验证添加过程无钥匙串重置提示。试验仅隔离 ACP 子进程，阻止该子进程启动钥匙串命令。从正常桌面环境用 用户指定的 Chrome Profile 打开 Google 授权。用户确认授权完成且无弹窗。ACP 保存的会话经身份核对，并通过官方 `/usage` 请求验证可用。桌面共享登录逐字节比对一致。这是接入前的独立试验证据。
- [x] 验证由本机程序经官方 ACP 发起浏览器授权，并收到成功回调。
- [x] 用实际 用户指定的 Chrome Profile 完成授权。从临时会话记录核对授权身份后，以隔离的 CLI 调用官方 `/usage`，返回 `SUCCESS`。试验会话在验证后删除。
- [x] 用真实 B 完成一次临时环境授权，核对 ACP 成功返回、实际授权身份及 A 的原有登录。
- [ ] 验证能否把 B 授权后的状态保存为现有切换流程可恢复的记录。用 Agents 完成 A → B → A，核对每次身份并发送实际请求。
- [x] 把流程接入现有 Add Account。用户在浏览器授权，LamDock 在成功后保存并显示邮箱。验证取消或失败时账号列表无新增记录。
  - 接入合同以授权返回的账号为准。当前 Agents 的登录和进程在录入时保持原状。使用现有安全存储、账号卡片和显式切换入口，取消、拒绝及超时不写入账号。
  - 前端先测试浏览器授权、取消和重试。后端先以假的 ACP 进程测试授权成功、取消、无效回调和重复录入。切换必须使用实机验证过的共享钥匙串；旧快照继续可读。

实机补充：Agents 设置和共享钥匙串均显示原账号为 A，旧 `state.vscdb` 登录行仍指向 旧账号。验证工具备份共享登录项，应用 ACP 授权得到的 B 会话并重启。Agents 设置确认 B，且 B 收到测试回复。切回时逐字节恢复 A 的钥匙串值并重启，Settings 确认 A，A 也收到测试回复。两次重启都未要求 Google 重登，但均显示了首次使用设置。验证工具只写入共享登录项，临时会话和备份已清理。

接入验证：345 项前端测试、85 项 Rust 单测和 75 项核心集成测试通过。覆盖浏览器授权、取消、超时、失败、重复保存、旧快照读取和原有切换回归。正式界面仍待双账号实机验收。

## 首屏账号识别

- [x] 启动时独立读取 LamDock 已保存账号和本机 Agents 记录的邮箱。额度请求未完成时先显示账号，保存后更新账号数。启动识别只读取本地元数据。

## 切换试用

- [x] 当前与已保存账号共用同一横向卡片网格，已知的当前账号直接显示实时额度。浏览器授权保存后关闭弹窗并确认邮箱。首次切走当前账号前保存其登录态，以便切回。
  - 用户实机验证浏览器授权和保存成功。随后修复当前账号被拆成通用额度卡、保存后停在对话框和切走未登记账号无法切回的问题。
  - 345 项前端测试、23 项 Antigravity Rust 测试、生产构建和 UI 冒烟通过。Chromium 以 1280px 验证并排，以 480px 验证换行，并确认未激活卡片不会被拉到当前卡片的高度。

- [x] 现有概览显示已录入的账号。切换期间锁定其他按钮并撤下旧额度，App 启动请求受理后显示待核验，失败后保留账号并允许重试。托盘保持现有界面并同步丢弃旧额度请求。
- 自动化验证完成。343 项前端测试和生产构建通过。82 项 Rust 单测、75 项核心集成测试与桌面命令编译通过。实机双账号验收待执行。
