# 杜堡工具箱

## DHL Pre-Alert 2.0

工具箱新增独立分页「DHL Pre-Alert 2.0」，原有 DHL Pre-Alert 的 13 列和 8 列导出保持不变。2.0 按多仓库和打包时间查询 iWMS 完整分页，只处理 JD0 开头的 DHL 明细，并复用当前个人 iWMS、FOP 会话及服务端 DHL 鉴权。

2.0 导出服务商 `centralized-piece-mgm-upload-template v1.2.1` 的 `DG Details` 工作表，共 18 列。逐条保留 iWMS 打包商品明细；同一 Piece ID 中有多个商品时分别占行，同一商品实装多件仍占一行。只填写 A–F、L–M 列：AWB、Piece ID、UN、UN 编号、PSN、类别、包裹电池净重和单位 `kg`。包裹电池净重 = FOP 商品单件电池净重 × iWMS `PACKAGE_QTY`；如 FOP 重量单位为 g，先换算成 kg。其余橘色列 G–K、N–R 留空。明确标记为非危险品且无 UN 的商品行会排除；危险品行缺少必填信息时阻止导出并列出问题行，避免生成部分文件。

2.0 使用前需登录 iWMS 与 FOP，并配置 DHL Tracking。查询实际服务商回执仍需在服务商系统中验证。

「DHL Pre-Alert」按仓库和打包时间查询 iWMS `aos_check_platform/checkPackageNumber`，支持多选仓库并汇总。生成时可选择新版 13 列危险品模板或旧版 8 列基础数据模板。页面右上角可切换中文和 English，选择会保存在当前浏览器中，并同步到包裹 ADR 页面。新版 13 列为：

- AWB number (waybill) / Piece ID number
- Destination country code / Destination ZIP code
- UN Nr / Proper shipping name / class / Packing group
- Tunnel Code / Number and type of packing items
- Net weight of battery (kg) / Transport categorie / Points

当前模板规则：Tunnel Code 固定为 `E`；包装固定为 `1 fibreboard box`；Packing group 固定为 `N/A`；Proper shipping name 直接使用商品详情接口的 `properShippingName`；UN3480/UN3481 的 Transport categorie 为 2，Points 按电池净重 kg × 3 计算。页面仍展示完整查询信息，下载文件只保留上述 13 列。

## 数据来源

- 复核打包结果：当前访问者登录 iWMS 后，可多选 `C0020000050`、`C0020000043`、`C0020000070` 并设置打包时间范围。每个仓库按 `M.CREATE_TIME / packingTime` 分别查询，每页 100 行；工具遍历全部分页并核对总数，然后合并结果并保留来源仓库。任一仓库结果达到 5000 行时提示缩短范围，不生成部分文件。仅保留 3PL 运单号以 `JD0` 开头的行；跨仓出现同一个包裹商品记录时提示核对，避免重复生成。

- DHL 主单号：MyDHL Tracking API，仅使用 iWMS 打包明细中以 `JD0` 开头的 `TRACKING_NO` 查询；UPS `1Z` 和其他承运商单号会被排除。
- 国家和邮编：iFOP 综合查询及销售出库详情接口，使用 iWMS 的 `OUTBOUND_NO` 查询。
- SKU 信息：使用 iWMS 的 FG 商品编码调用 iFOP 商品分页及详情接口，补充危险品字段；详情接口字段为空时保持为空，不根据危险品标记猜测 UN Code。
- 数量：读取 iWMS 的 `PACKAGE_QTY`，因为实际包装数量不是商品主数据。

查询后的 Pre-Alert 生成仍按每批最多 500 行处理；前端逐批运行并核对返回行数。新版和旧版使用同一份 iWMS 查询结果，仅导出模板不同。

FOP 请求统一按约每 0.7 秒启动一次。遇到“操作过于频繁”、HTTP 429/503 或超时会自动退避重试，最多 4 次。批量数据越多，生成时间越长，请保持页面打开直至完成。

iWMS 订单号如因拆包带有末尾序号（例如 `_2`、`_3`、`-2`、`-3`），程序仅在查询 FOP 时自动去除该后缀，再把国家和邮编返填到原来的每个包裹行；iWMS 明细和 DHL 子单号不会被修改。

页面会展示商品接口中实际维护的 UN Code、电池净重及其他危险品字段；未维护的字段保持为空，后续仍可与现场危险品台账合并。

## iWMS 交接查询分页

网站第二个分页支持按交接完成时间查询以下仓库，可多选：

- `C0020000050`
- `C0020000043`
- `C0020000070`

每个仓库分别调用 WMS SmartQuery，并自动遍历全部分页后合并结果。可按承运商枚举多选筛选，不选择承运商时返回全部结果。页面只返回 SO 单号、`ship_no`、承运商名称和交接容器号四列，并支持浏览器打印和 Excel 导出；单次最多 5000 行。

该功能要求用户连接 JD 内网或 VPN，并使用自己的 iWMS 登录会话。点击“登录 iWMS”后在弹出的个人登录窗口完成登录，程序会从授权请求中获取当前会话 Token 和登录账号；Token 仅保存在该访问者的服务端内存中，不写入页面、文件、日志或安装包，服务重启后需重新登录。

## DHL Pre-Alert 旧版模板

在 DHL Pre-Alert 页选择「旧版 · 8 列基础数据」。DHL 提供主单号，FOP 出库详情提供目的国家和邮编，商品编码、商品名称、商家 SKU 和数量来自 iWMS 打包查询。导出的「基础数据」工作表共八列，可与现场危险品台账合并。切换模板后需要重新点击「开始生成」。

## CMR

第四分页支持每批最多 100 个不同单号。选择大疆后输入客户订单号，选择安克或通用后输入 SO。连在一起的固定长度 SO 会拆成独立行。每 50 个单号一组查询 FOP 销售出库单，再读取每个 SO 的托盘明细。同一个托盘号只统计一次。托盘记录须逐托返回有效重量，才会生成预览。每页使用完整 CMR 表单，仅第 6 栏按每页最多 12 个单号依次填充，全部页保存在同一份 PDF 中。

第 2 栏在大疆和通用模板中填收件人地址。若地址受保护，工具用当前 FOP 会话查询 CMR 所需字段。若未取得完整地址，可以核对后补录。安克模板逐批读取 FOP 报文中的 `serviceProductName`，完整写入第 2 栏。若报文未提供名称，请在 FOP 核对后重新生成。通过「打印 CMR」可打开浏览器打印窗口或另存为 PDF。

## 包裹 ADR

第五分页输入交接批次号并选择仓库。工具先从 iWMS 交接查询取得批次内的发货容器和包裹，再逐容器查询打包明细，并按批次包裹号筛选，随后用 FOP 商品主数据补齐危险品和计分字段。支持单包 PDF 预览和按仓库、发货容器分组的 ZIP 下载。iWMS 和 FOP 各自登录一次后，工具箱内使用该系统的功能共享当前个人会话。

ADR 预览中的运输类别、危险标签、隧道代码和包装等级可从 `adr/adr-table-2025.json` 补充。数据来源是文件中标明的 ADR 2025 第 3.2 章表 A。有多个条目时，只有匹配条目取值一致的字段才补充。UN1950、UN2037 的 5F 条目须有对应分类代码。无法确定的字段继续列为待核，FOP 分数及豁免标记继续用于计分。

一键启动会检查 ADR 所需的 Python 3.10+ 和 `reportlab`。缺少 Python 时通过 `winget` 安装，缺少 `reportlab` 时在工具箱目录的独立 Python 环境内安装。已有可用环境时直接复用。如 Python 不在 PATH，可用 `ADR_PYTHON` 指定可执行文件。

## SO → PL 托盘

输入最多 100 个不同的 SO 单号。使用个人 FOP 会话查询销售出库托盘明细，每个 SO–PL 关联显示一行，同一个 SO 的多个托盘逐行列出。第三列按原 PL 号生成 Code 128 一维条码。

## 本机启动

启动脚本会核对本机端口上运行的工具及版本。若识别到旧版杜堡工具箱，会先停止旧实例，确认新版就绪后再打开页面。同版本重复启动会复用正在运行的实例，其他应用占用端口时会显示错误。页面标题旁会显示实际运行的版本。切换版本会重建本地服务，个人 FOP 和 iWMS 会话需要重新登录。

必须先右键 ZIP 压缩包并选择“全部解压”。不要在压缩包预览窗口中直接双击脚本，否则 Windows 只会临时解出 `.cmd`，找不到旁边的 PowerShell 和程序文件。

直接双击：

`Start-DHL-PreAlert.cmd`

脚本每次都会快速检查 Node.js：已有 20+ 版本就直接跳过；缺失或版本过低时通过 Windows `winget` 自动安装当前 Node.js LTS。第一次运行还会自动安装项目依赖，然后在后台启动服务并使用系统默认浏览器打开页面；后续双击只做检查，不会重复安装。默认地址为：

`http://127.0.0.1:8788/`

需要停止后台服务时，双击 `Stop-DHL-PreAlert.cmd`。

DHL Basic Auth 和 Production/Test 环境通过页面顶部的 `DHL Tracking` 管理员入口维护，不需要写入前端或启动脚本。

首次查询 FOP 地址时，页面会检查当前访问者的个人登录会话。会话无效时点击“打开个人登录页面”，程序会弹出 JD 登录窗口；使用者可在窗口内自行扫码或登录。登录成功后，会话只绑定到当前浏览器。

系统默认浏览器仅用于显示本工具页面。弹出 FOP 登录页面时会优先使用 Chrome；未安装 Chrome 时自动使用 Windows 自带的 Microsoft Edge。因此普通 Windows 电脑无需额外安装 Chrome。若电脑没有 `winget` 或禁止软件自动安装，Node.js 仍需由管理员预装。

## 页面状态卡

- 点击 `DHL Tracking`：首次在服务器本机设置管理员账号；以后需管理员验证后才能修改 DHL Basic Auth 和 Production/Test 环境。管理员配置及 DHL 鉴权保存在服务器私有配置文件中，不返回普通页面。
- 点击 `FOP 出库详情`：分别检查 JD 内网连接和当前浏览器的 FOP 登录会话。内网已连接但会话无效时，可打开独立 JD 登录窗口自行操作；不同访问者的 Cookie 和查询相互隔离。
- 首次管理员设置仅允许从服务器本机访问，避免共享站点上线后被普通用户抢先设置。

## 安全

- DHL 凭据只保存在启动进程或服务器私有配置中，不写入前端页面。
- 管理员首次保存后，DHL 凭据会写入 `.private-config.json`；该文件不随代码分发且不得提交到 Git。
- FOP Cookie 仅保存在服务器内存中的个人会话里，不写入磁盘；服务重启或个人会话过期后需要重新登录。
- 凭据、Cookie 和完整 FOP 响应不会写入导出 Excel 或应用日志。
- 默认仅监听 `127.0.0.1`。

## 内网共享部署

本工具不是纯静态网页。运行服务器必须同时满足：

- Node.js 20 或更高版本；
- 已安装 Google Chrome 或 Microsoft Edge，Playwright 可以启动其中一个浏览器；
- 服务器自身能够访问 DHL API 和 JD iFOP 内网；
- 单实例长期运行，以保留各访问者的内存会话。

普通免费静态托管（只上传 HTML/CSS/JavaScript）不能运行本工具。公共云主机即使能运行 Node.js，只要主机本身没有 JD 内网路由，也无法查询 FOP；访问者电脑连接内网不能替代服务器的内网连接。

在一台长期连接 JD 内网的 Windows 电脑或内网服务器上，可以运行：

```powershell
.\start-shared.ps1
```

默认监听 `0.0.0.0:8788`，同一内网的使用者访问 `http://<服务器IP>:8788/`。Windows 防火墙或公司网络策略需要允许该端口。

首次配置时，管理员需在部署服务器本机访问页面，点击 `DHL Tracking` 创建管理员账号并保存 DHL 鉴权。不要复制现有 `.private-config.json`；应在目标服务器重新配置。

若通过 HTTPS 反向代理发布，运行：

```powershell
.\start-shared.ps1 -Https
```

此时会为个人会话 Cookie 启用 `Secure`。反向代理需把 HTTPS 请求转发到本机 `8788` 端口。

每位使用者首次使用时点击 `FOP 出库详情`，再点击“打开个人登录页面”，在弹出的 JD 窗口中自行登录。FOP Cookie 只保存在该服务器进程的个人内存会话中；服务重启或会话过期后需要重新登录。

## 上游接口输入与输出

| 系统/接口 | 主要输入 | 输出及用途 |
|---|---|---|
| iWMS SmartQuery `deliveryResultQuery` | 仓库、交接时间范围或批次号、分页 | 按时间查询返回 SO、尾程运单号、承运商、容器；按批次查询返回批次、容器与包裹关联 |
| iWMS SmartQuery `checkPackageNumber` | 仓库、发货容器号、分页 | 返回包裹号、尾程运单号、SO、FG、实装数量、包裹重量等打包明细 |
| FOP `queryOutStockPageByPost` | SO 或客户订单号列表、出库类型和分页 | 销售出库单、客户编码、客户订单号、服务产品名称 |
| FOP `quickQuerylAllOrder` + `outStockController/view` | 源表订单号；随后以 SO、客户单号和客户编码查详情 | 定位销售出库单，读取目的国家、邮编及收件地址 |
| FOP `security/batchDecrypt` | 出库单标识、客户编码、待解密地址字段 | 返回可供 CMR 使用的明文地址字段 |
| FOP `getOutstockPalletInfo` | SO | 返回 PL 托盘号、托盘数量、托盘重量及重量单位 |
| FOP `queryGoodsPage` + `goodsController/view` | FG 商品编码；再传商品编码和客户编码 | 返回商品主数据与危险品属性，包括 UN、PSN、类别、电池净重、豁免标记和 ADR 分数；空值保持空值 |
| DHL MyDHL `GET /tracking` | Excel 中 JD0 开头的件号 `pieceTrackingNumber` | 返回对应的 DHL 主单号 `shipmentTrackingNumber`；此功能不查询事件轨迹 |

工具使用 iWMS SmartQuery、FOP 和 DHL Tracking API；当前代码没有直接调用 TMS API。TMS 轨迹问题需另有 TMS 请求/响应证据后，才能登记具体接口契约。
