# AGY-001-01 保存官方登录态

- **Todo ID**: AGY-001-01
- **Execution Map**: [execution-map.json](execution-map.json)
- **Todo maturity**: DECOMPOSED
- **Task detail format**: v1
- **Source baseline**: [开发设计](../../AGY-001-antigravity-app-account-plan.md) SHA-256 `302e6eb0c4f61e9aabb1480f526c28a650b1a2fc03bbe2ba780b4c7eaf60bf1f`

## Outcome

显式采集登录后的原生账号，验证身份一致，钥匙串保存会话，持久化展示清单。

## Contract

- **Requirements**: `REQ-04`、`REQ-05`、`REQ-06`、`REQ-09`、`REQ-10`、`REQ-13`、`REQ-14`
- **Produces**: `artifact:agy-native-accounts`
- **Gates**: `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --lib --test phase1_core` · `cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml --bin localagentmanager --locked`

## Tasks

- [x] `T01` 保存和读回
  - **Test and RED**: 新增账号模块测试，A/B 分开、重复保存更新同一 ID、拒绝身份不一致、存储失败与无凭据 DTO。缺少模块先失败。
  - **Execution logic**: 打开只读 SQLite 事务获取认证行，与共享钥匙串身份对齐；按邮箱查找稳定 ID，分开存储元数据和会话。
  - **Files and responsibilities**: Antigravity accounts、native、account_tests，复用版本化存储及 macOS Security Framework。
  - **Verification**: Rust 聚焦测试和可用原生结构检查。
  - **Artifact handoff**: 交付读账号清单、显式记住当前会话和按 ID 加载能力。

## Tests

- Rust 聚焦测试和可用原生结构检查。

## Done

- [x] 通过本节点 Gate 并记录证据。

## STOP conditions

真实身份或会话无法验证时保留未交付状态。

## Evidence and handoff

先运行测试确认缺少账号模块时失败。保存、重复录入、身份冲突和凭据隔离随后通过。原生适配器以临时 SQLite 文件验证只改两项认证数据。macOS 原生分支通过编译，本机已确认独立 App、认证数据表结构与共享钥匙串项存在。真实账号写入和切换由 AGY-001-03 验收。
