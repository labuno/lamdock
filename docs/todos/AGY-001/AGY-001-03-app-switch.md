# AGY-001-03 桌面 App 手动切换

- **Todo ID**: AGY-001-03
- **Execution Map**: [execution-map.json](execution-map.json)
- **Todo maturity**: DECOMPOSED
- **Task detail format**: v1
- **Source baseline**: [开发设计](../../AGY-001-antigravity-app-account-plan.md) SHA-256 `302e6eb0c4f61e9aabb1480f526c28a650b1a2fc03bbe2ba780b4c7eaf60bf1f`

## Outcome

对目标 App 串行执行退出、应用、启动，在真实双账号上验收。

## Contract

- **Requirements**: `REQ-01`、`REQ-04`、`REQ-07`、`REQ-08`、`REQ-09`、`REQ-10`、`REQ-11`、`REQ-12`、`REQ-13`、`REQ-15`
- **Produces**: `artifact:agy-desktop-switch`
- **Gates**: `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --lib --test phase1_core` · `cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml --bin localagentmanager --locked` · `两账号 macOS Agents App A → B → A 实际请求`

## Tasks

- [ ] `T01` 切换和回滚
  - **Test and RED**: 先写已运行、已退出、账号不存在、退出不成功、写入失败、启动失败与拒绝重入测试。
  - **Execution logic**: 预检目标快照和 App → 等退出 → 采集并按需保存离开账号 → 写入目标 → 启动。失败时恢复旧记录，按原运行状态尝试启动。返回待核验。
  - **Files and responsibilities**: Antigravity accounts 负责编排，native 使用 AppKit 和真实登录项，Tauri 注册操作。
  - **Verification**: 跑 Rust 聚焦测试并用两个账号验证原生闭环，记录真实请求和历史可见性。
  - **Artifact handoff**: 交付可调用的切换命令与双账号实机验收结果。

## Tests

- 跑 Rust 聚焦测试并用两个账号验证原生闭环，记录真实请求和历史可见性。

## Done

- [ ] 通过本节点 Gate 并记录证据。

## STOP conditions

真实身份或会话无法验证时保留未交付状态。

## macOS 实机验证步骤

1. 打开 LamDock。用官方 Agents App 登录测试账号 B 并完成一次请求。用 LamDock 顶部 **Add Account → Antigravity Account → Save current account** 保存 B。
2. 用官方 Agents App 登录测试账号 A 并完成一次请求。通过同一入口保存 A。在 **Overview → Antigravity** 确认两张已保存的账号卡。
3. 在 B 的卡片上点 **Switch and restart**。看到重启请求提示后，打开 Agents 设置确认 B，并以 B 实际发送一条消息，检查是否要求重登。
4. 在 A 的卡片上用相同操作切回。核对身份、完成一次请求并查看原有对话或工作区。验收记录只写操作结果。

## Evidence

退出失败、并发请求、完整切换时序、SQLite 行缺失和写入/启动失败后的回滚均已用测试替身验证。真实账号的切换命令尚未调用，等待上述双账号实机验证。

- 实机缺陷修复：正常退出 Agents 后，AppKit 对象在后台线程上可能仍报告运行。先以退出的子进程和仍在运行的进程测试等待边界，再将实际退出确认改为检查进程是否已经退出。账户切换的实机验收仍单独记录。
- 已用独立验证工具完成 A → B → A，并核对两次真实对话回复。LamDock 切换按钮已接入共享登录项路径，正式界面实机验收待执行，详见[账号卡片 Todo](AGY-001-04-account-dashboard.md#从-add-account-发起浏览器授权)。
