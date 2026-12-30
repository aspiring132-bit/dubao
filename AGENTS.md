# 本仓库工作约定

- 先读 `README.md`、`case/CASE.md` 和相关专题文档，再改功能或回答需求状态。
- `toolbox/` 是当前可运行的本地工具；`case/` 还包含其他团队系统的需求、UAT 和未上线方案。不要把需求稿或测试通过等同于当前工具箱实现或生产上线。
- 涉及 FOP、iWMS、DHL、UPS 或 ADR 字段时，核对当前代码、接口响应和具体货物；UN Code、豁免、ADR 分数、净重和包装不得根据相似商品猜填。
- 个人登录态、DHL/UPS 密钥、Cookie、Token、真实客户地址和运行日志不得提交到 Git。新增文件先运行 `python scripts/security_scan.py`。
- 修改工具箱后运行相关测试，核对导出文件或 PDF 的实际内容，再更新 `toolbox/README.md` 和 Case 记录。离线包的存在不代表生产接口或服务商导入已验收。
- 使用 JD 内网功能需要本机或运行服务的机器具有内网/VPN 路由，并由使用者本人登录；GitHub 仓库不提供或继承个人会话。
