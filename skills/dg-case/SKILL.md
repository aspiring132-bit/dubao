---
name: dg-case
description: 维护欧洲危险品系统 Case、杜堡工具箱和 ADR/Pre-Alert 需求时使用。
---

# 欧洲危险品 Case 工作技能

1. 先读仓库根目录 `README.md`、`AGENTS.md` 和 `case/CASE.md`，再读与问题对应的专题文档。对于功能范围，优先读 `docs/功能与状态.md`。
2. 明确区分：已确认业务规则、需求方案、UAT 通过、工具箱代码实现、生产接口实测、服务商最终接收。每一层都需要对应证据，不跨层推断。
3. FOP/iWMS/DHL 相关功能以 `toolbox/server.mjs`、`toolbox/adr/` 和实际响应为准。普通仓与危险品仓、豁免与 0 分、包裹与卡车 ADR 的规则分别核对。
4. 使用现场工具时，运行服务的电脑需有 JD 内网/VPN；用户本人完成 FOP/iWMS 登录。管理员自行配置 DHL 凭据，不在文档、脚本或 GitHub 中存储。
5. 修改前定位输入、字段映射和输出；修改后运行相关测试并读取真实导出内容。仅有 HTTP 200、生成成功或浏览器预览不代表服务商已接收。
6. 新增文件提交前运行 `python scripts/security_scan.py`，检查实际 Git 暂存内容，不上传 Cookie、Token、密码、浏览器配置、日志或客户私密数据。
