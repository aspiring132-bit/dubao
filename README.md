# 欧洲危险品系统 Case 与杜堡工具箱

本仓库集中保存危险品系统一至三期需求、现场操作资料、接口验证材料，以及可在 Windows 本机运行的杜堡工具箱源码和离线安装包。仓库应保持 **Private**。京东内网、FOP/iWMS 个人会话和 DHL 鉴权仍需在使用设备上单独配置。

## 在另一台 Windows 电脑上使用

1. 下载 [离线安装包](release/Dubo-Toolbox-v25.5.0-Windows-x64-Offline.zip)，选择 Windows“全部解压”。
2. 在解压后的文件夹双击 `Start-DHL-PreAlert.cmd`，打开 `http://127.0.0.1:8788/`。
3. 连接 JD 内网或 VPN；在页面中按需登录个人 iWMS、FOP 会话。DHL 管理员在页面中配置鉴权。不同电脑的个人会话不会从 GitHub 继承。

离线包为工具箱 **v25.5.0**。Case 中后续需求文档不代表这些需求都已进入该版本。使用源码开发或安装，参见 [工具箱说明](toolbox/README.md)。

## 内容索引

| 路径 | 内容 |
| --- | --- |
| [case/CASE.md](case/CASE.md) | 危险品系统 Case 时间线、已确认结论与待办 |
| [case/危险品系统一至三期需求盘点与关键变化-2026-12-10.md](case/危险品系统一至三期需求盘点与关键变化-2026-12-10.md) | 一至三期需求范围与变化 |
| [case/危险品系统功能按入库在库出库传站派送分类-2026-12-11.md](case/危险品系统功能按入库在库出库传站派送分类-2026-12-11.md) | 按作业环节整理的功能清单 |
| [case/UPS-Postman-Production-UN3268](case/UPS-Postman-Production-UN3268) | UPS 危险品接口示例；生产请求需按说明补齐并核验数据 |
| [case/ADR-标签图片](case/ADR-标签图片) | 危险品标记示例图片及说明 |
| [toolbox](toolbox) | 杜堡工具箱源码、启动脚本、ADR 服务和测试 |
| [templates](templates) | DHL Pre-Alert 2.0 服务商模板原件 |
| [docs/功能与状态.md](docs/功能与状态.md) | 可运行功能和 Case 需求的状态边界 |
| [skills/dg-case/SKILL.md](skills/dg-case/SKILL.md) | 在另一台设备继续处理本 Case 的工作方法 |

## 数据边界

此仓库不包含 DHL 密码、API Token、FOP Cookie、iWMS 个人会话、浏览器配置、Node/Python 依赖目录或运行日志。离线包自带运行时；源码方式安装依赖需要网络。不得把 `.private-config.json` 或本地个人会话提交到 Git。

文档中有历史版本、测试示例和待确认方案。正式业务结论应以最新接口、实际报文及 Case 中的最新确认记录为准。
