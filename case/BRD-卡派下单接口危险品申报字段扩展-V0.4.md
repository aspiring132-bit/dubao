# BRD：卡派下单接口危险品申报字段扩展

| 项目 | 内容 |
|---|---|
| 版本 | V0.4 |
| 状态 | Draft，待业务、合规、产品、研发及承运商评审 |
| 日期 | 2026-11-11 |
| 需求范围 | JD 物流开放平台“卡派下单标准接口”危险品申报结构及运输文件引用 |
| 接口文档 | [卡派下单标准接口 `/truckDelivery/placeOrder`](https://iopen.jdl.com/eu/#/open-business-document/api-doc/2661/3214) |

> 本文的“现有字段”依据目前可见接口文档及 GEODIS/DHL 字段资料。“建议字段”是待评审的接口方案，不代表已批准、开发或上线。对供应商字段表中未明确的必填条件、长度冲突和映射规则，均单独标出待确认，不推断为既定事实。

## 1. GEODIS 与 DHL 当前接口结构及危险品层级

### 1.1 GEODIS

GEODIS 文档版本标为 `2026.01.2`，下单操作为 `POST /api/wsclient/enregistrement-envois`。这是 API 报文模型分析，不代表 GEODIS 内部源代码的类关系。

下单结构可概括为：

```text
EnregistrementEnvois
└── listEnvois[]                     每票 Envoi/Shipment
    ├── expediteur                   发件方
    ├── destinataire                 收件方
    ├── listUmgs[]                   包件/Handling Units（可描述托盘及尺寸重量）
    └── listMatieresDangereuses[]    危险品申报明细
```

**危险品信息处于每票 `Envoi` 运单/Shipment 层级**：`listMatieresDangereuses[]` 与 `listUmgs[]` 是同一票 `Envoi` 下的并列结构；危险品明细本身不是 SKU 主数据，也没有在此请求模型中嵌套到每个托盘/UMG 内。明细可以有 UN、包装和数量数据，但本次文档未显示每条危险品明细与某个 UMG 的直接关联字段。若业务要求按托盘定位，须由我方保留关联并确认 GEODIS 是否支持接收该关联。

GEODIS 危险品明细字段（按用户提供的 Model 截图及 GEODIS API 文档核对）：

| GEODIS 字段 | 含义/格式 | 说明 |
|---|---|---|
| `noONU` | UN 编号，数字字符串 | 泛型模型截图为最长 10 位；下单操作 schema 曾显示 `String 4car.N`，定义冲突，联调前按具体操作确认。 |
| `groupeEmballage` | 包装等级，最长 4 位字母数字 | 按 UN/适用法规判断；不适用时不传。 |
| `classeADR` | ADR 类别 | 泛型 Model 截图最长 10 位；下单操作 schema 曾显示最长 3 位，需确认具体操作限制。 |
| `codeTypeEmballage` | 包装类型代码，最长 4 位字母数字 | 需要 GEODIS 代码集和实际包装映射；不能用 `Pallet/Box` 等运输单元类型替代。 |
| `nbEmballages` | 包装件数，整数，最多 3 位 | 实际申报包装数；具体统计口径待确认。 |
| `nomTechnique` | 技术名称，最长 35 位 | 字符集在截图中为字母数字；需确认正式运输名称映射及字符规则。 |
| `codeQuantite` | `PBT` / `PNT` / `LTR` | `PBT` 毛重、`PNT` 净重、`LTR` 升数。 |
| `poidsVolume` | 数值，精度格式 `15,3` | 按数量口径提供重量或体积；单位和粒度待 GEODIS 确认。 |
| `dangerEnv` | Boolean | 环境危害标记。 |
| `poidsQteLimiteeMD` | 数值，kg | LQ 危险品重量，运单层汇总字段。 |
| `dangerEnvQteLimiteeMD` | Boolean | LQ 环境危害标记。 |
| `nbColisQteExcepteeMD` | Integer，最多 3 位 | EQ 包装件数。 |
| `dangerEnvQteExcepteeMD` | Boolean | EQ 环境危害标记。 |

GEODIS 的 `DocumentEnvoi` 资料截图展示了 `pieceJointe`（Base64 附件对象）和 `visibiliteDestinataire`（收件人是否可见）。截图未完整展示附件的文件类型、大小限制和错误回执，不能据此认定所有 ADR/DGD 文件均可通过该对象传递。查询/回单模型里的 `avecMatiereDangereuse`、`poidsADR` 等字段不应自动当成下单请求字段。

### 1.2 DHL Freight

DHL Freight Shipment Booking API 的请求有 Shipment 和 `pieces[]` 两层。用户补充的 API schema 明确显示：Shipment 根对象有 `dangerousGoods` 布尔标志；每个 `pieces[]` 可有自己的 `dangerousGoods[]` 危险品明细数组（每 piece 最多 999 条）。因此 DHL 同时有**订单/Shipment 层的危险品总标志**和**包件/piece 层的危险品申报明细**，不是 SKU 级对象，也不是只有订单级字段。`pieces[].id` 可使用 SSCC 标识物流单元；DHL schema 没有 SKU 商品编码字段，需我方保留 goodsCode 与 piece 的关联。

```text
Shipment
├── dangerousGoods                 Shipment 级 true/false 标志
├── totalNumberOfPieces / totalWeight / totalVolume
└── pieces[]                       每个物流包件/托盘
    ├── id                         SSCC/物流单元标识
    ├── packageType                外层包件类型（如 PAL）
    ├── numberOfPieces / weight / volume / dimensions
    └── dangerousGoods[]            此 piece 上的一条或多条 DG 明细
        ├── unNumber / adrClass / properShippingName / packageGroup
        ├── grossWeight / quantity measurement / numberOfPieces
        └── packageType / environmental / LQ/EQ / other conditional fields
```

Shipment/包件字段限制（来自用户粘贴的 DHL Shipment Booking API schema；仅列与结构及危险品关联较大的字段）：

| DHL 字段 | 类型/限制 | 必填与说明 |
|---|---|---|
| `id` | String，最大 13 | Shipment tracking ID；可留空，由 DHL 分配。 |
| `productCode` | String，最大 3 | 产品代码；可用产品列表/产品匹配接口确认。 |
| `totalNumberOfPieces` | Integer，最大 999 | Shipment 总件数；DHL `pieces[]` 最多 999 条。 |
| `totalWeight` | Number，最大 99999 | Shipment 总重量，kg。 |
| `totalVolume` | Number，最大 999 | Shipment 总体积，m³。 |
| `pieces` | Array，最少 1，最多 999 | Shipment 中的物流包件/Handling Units。 |
| `pieces[].id` | schema 显示为 String 数组，元素最大 35 | 描述为 SSCC 物流单元标识；可留空请求 DHL 自动分配。源文本把 `id` 的 shape 展示为数组，具体是否数组或单个 String 待 DHL 确认；不是 SKU 编码。 |
| `pieces[].goodsType` | String，最大 70 | piece 级普通货物描述。 |
| `pieces[].packageType` | String，最大 4 | 外层物流包件类型，示例 `PAL`；值受产品支持类型约束。与危险品明细里的 ADR `packageType` 不同。 |
| `pieces[].numberOfPieces` | Integer，1..999 | 外层件数。与危险品明细中的 `numberOfPieces` 语义不同。 |
| `pieces[].weight` | Number，最大 99999 | piece 重量，kg。 |
| `pieces[].dangerousGoods` | Array，最多 999 条 | 挂在 piece 下的危险品记录。 |
| `dangerousGoods`（Shipment 根层） | Boolean | 手册要求 Booking 必填；`false` 表示不处理危险品记录。 |

DHL `pieces[].dangerousGoods[]` 明细（限制优先按用户提供的 Shipment Booking API schema；括号内补充 Product Manual 的规则）：

| DHL 字段 | 类型/限制（API schema） | 必填/条件及说明 |
|---|---|---|
| `dgmId` | Integer，未给长度上限 | 仅使用 DHL Vendor DG Office 时相关；否则省略/留空。Product Manual 亦允许省略或传 `0`，我方不建业务字段。 |
| `adrClass` | String，最大 7 | ADR 类别；Product Manual 表示 LQ/EQ 可不填。 |
| `unNumber` | String；schema 未标长度 | UN 编号；Product Manual 标为 `N4`，按 4 位数字映射。 |
| `properShippingName` | String，最大 45 | 正式运输名称。 |
| `flashpointValue` | String；schema 未标长度 | 摄氏度；Product Manual 标为 `N4`。数字格式/负数支持待确认。 |
| `packageGroup` | String，最大 3 | Packing Group；手册值 `I` / `II` / `III` 或空。 |
| `tunnelCode` | `AN..6`（可变长，最多 6 字符）；API schema 为 String 最大 6 | Product Manual 标记 Booking 必填。`AN..6` 是类型/长度约束，不是枚举；示例为 `B/E`。允许代码应按适用 ADR 版本、UN 条目及危险品明细核验，不能仅靠长度校验。DHL 对 `-`、空值及豁免场景的接收规则待确认。 |
| `grossWeight` | Number；schema 未标长度 | Product Manual 表示每条危险品的毛重（kg），并标 Booking 必填。 |
| `quantityMeasurementUnitQualifier` | String，枚举 `KG`,`LTR` | 数量计量单位。 |
| `quantityMeasurementValue` | Number；schema 未标长度 | 数量计量值。 |
| `numberOfPieces` | Integer；schema 未标范围 | 危险品明细内单位/包装数量；与外层 `pieces[].numberOfPieces` 区分。 |
| `packageType` | String，最大 5 | 官方 ADR 包装代码；与外层 `pieces[].packageType` 物流包件代码区分。Product Manual 标 `AN..6`，长度存在差异，待 DHL 确认。 |
| `officialNameTechDescription` | String，最大 256 | UN N.O.S. 需要时补充化学物质技术名称。Product Manual 标 `AN..70`，长度存在差异，待 DHL 确认。 |
| `marinePollutant` | Boolean | 海洋污染物标志。 |
| `marinePollutantName` | String，最大 45 | 海洋污染物名称。Product Manual 标 `AN..70`，长度存在差异，待 DHL 确认。 |
| `exceptedQuantity` | Boolean | EQ 标志。 |
| `limitedQuantity` | Boolean | LQ 标志。 |
| `emptyContainer` | Boolean | 空容器标志。 |
| `environmentHazardous` | Boolean | 环境危害标志。 |
| `waste` | Boolean | 废弃物标志。 |
| `netExplosiveMass` | Number；schema 未标长度 | Class 1 按 Product Manual 必填。 |

DHL 产品手册另有服务限制和拒收类别。即使 payload 字段完整，也必须根据实际国家、产品代码、线路和已批准的危险品能力配置判断是否可订舱。DHL 手册还说明 DGD/IMDG 文件需按当地客服邮件流程提供；Shipment Booking schema 中的 `documents`/附件并未在本次粘贴结构中显示，不能假定 booking 请求已经完成文件交付。

### 1.3 两家层级对比结论

| 维度 | GEODIS | DHL Freight |
|---|---|---|
| 请求/Booking | `EnregistrementEnvois.listEnvois[]` | Shipment Booking |
| 危险品总标志 | 本次 GEODIS 下单 schema 未显示单独 flag，是否由数组推导待确认 | Shipment 根层 `dangerousGoods` Boolean |
| 危险品明细挂载点 | 每票 `Envoi` 下的 `listMatieresDangereuses[]`，与 `listUmgs[]` 并列 | 每个 `pieces[]` 下的 `dangerousGoods[]`；Shipment 层另有总标志 |
| 与 SKU 的关系 | API 未显示 SKU 级主数据结构 | API schema 未显示 SKU 字段；`pieces[].id` 是 SSCC/物流单元 ID |
| 与托盘/包件的关系 | UMG 与危险品列表并列；本次 schema 未显示危险品行到 UMG 的直接引用 | 明确 piece/托盘级关联；每 piece 可有多条 DG 记录 |
| 文件 | 显示 Base64 附件对象；文件类型/限制待确认 | 当前 schema 未显示 booking 附件字段；DGD/IMDG 手册要求当地邮件流程 |

因此，我方应同时维护 SKU 级危险品属性和运单级实际申报；申报明细应关联实际包件/托盘。承运商适配器按 GEODIS 运单粒度或 DHL piece 粒度转换，不把某一家 schema 原样当成全局模型。
## 2. 我方现有开放平台接口结构

### 2.1 接口与方向

- 接口名称：卡派下单标准接口。
- 路径：`/truckDelivery/placeOrder`。
- 当前文档调用方向：**京东物流 → 开发者**；本 BRD 改造对象是 JD 发给开发者/承运服务商的下单请求。
- 文档更新时间：2025-05-23。
- 请求参数表显示 `request` 根对象，但当前 JSON 示例字段在顶层，没有显式 `request` wrapper；正式改造应同时澄清报文包装层级。

### 2.2 现有请求层次

```text
request (参数表中的根对象；JSON 示例未显示该 wrapper)
├── clientAccountId / clientReferenceOrderNumber / referenceNumber1..3
├── shipmentType / serviceProductCode / pickup & delivery time / vehicleType
├── totalVolume / volumeUnit / totalWeight / weightUnit / totalValueOfGoods / currency
├── goodsDescription / incoterm / handlingInstruction1..2
├── shipper (联系人、电话、国家、省州、城市、邮编、地址等)
├── consignee (联系人、电话、国家、省州、城市、邮编、地址等)
├── freightInfoList[] (LTL/Groupage 条件必填)
│   └── freightInfo (type、description、referenceNumber、quantity、dimensions、weight、goodsCategory、valueOfGoods、currency)
└── valueAddedService (needInsurance / insuranceAmount / insuranceCurrency)
```

现接口没有 `dangerousGoods` 标志、UN、危险品类别、包装等级、危险品包装代码、限量/例外数量、环境危害、净/毛重口径、危险品文件等结构化字段。`goodsDescription`、`goodsCategory` 和操作说明是通用描述，不能替代合规申报。`freightInfoList` 的 `type` 表示 `Pallet/EP/Box/Carton/Caylord` 等运输单元，也不是危险品类别；且该列表只在 LTL/Groupage 条件必填，因此不能作为所有运输方式的唯一危险品承载节点。

## 3. 改造建议与新增字段

### 3.1 设计原则

1. 在下单请求中新增运单级 `dangerousGoodsDeclaration`，与商品/货物信息并列；当一票包含多个危险品时，通过 `items[]` 表示多条申报。
2. 每条危险品明细通过 `goodsCode` 关联商品，通过可选 `handlingUnitRef` 关联实际包裹/托盘。商品资料保存稳定的 UN/分类属性；运单明细承载本票实际包装、数量和重量。**不要只将危险品字段嵌入 `freightInfoList` 托盘对象。**
3. `dangerousGoodsDeclaration` 在兼容旧调用时可省略；当承运商/服务产品要求申报时必须提供。提供对象后必须明确 `dangerousGoods=true/false`。如为 true，`items` 必须非空。
4. 以下长度是建议的 JD 统一接口上限；适配器还必须校验供应商更严格限制。GEODIS 和 DHL 有长度差异，禁止截断字段后继续下单。
5. 条件必填由危险品类别、运输法规、承运服务产品和国家规则共同决定；规则需版本化配置，不在代码中对单一承运商硬编码。

### 3.2 顶层危险品对象

| 新增字段 | 类型/最大长度 | 必填规则 | 枚举/校验 |
|---|---|---|---|
| `dangerousGoodsDeclaration` | Object | 兼容期可选；命中危险品申报场景时必填 | — |
| `dangerousGoodsDeclaration.dangerousGoods` | Boolean | 对象存在时必填 | `true` / `false`。为 false 时 `items` 应为空或不传；为 true 时必须至少 1 条。 |
| `dangerousGoodsDeclaration.items` | Array<Object> | `dangerousGoods=true` 时必填，至少 1 条 | 一条表示一个申报危险品记录；允许多 UN、多包装记录。 |

### 3.3 每条申报明细字段

| 新增字段 | 类型/最大长度 | 是否必填 | 条件必填（什么条件下必填） | 枚举/校验与映射 |
|---|---|---|---|---|
| `items[].goodsCode` | String(128) | 是 | 每条危险品申报均需关联商品 | SKU code；必须能关联订单中的商品。 |
| `items[].handlingUnitRef` | String(128) | 条件必填 | 多包件且需逐件申报，或目标服务要求包件级关联时必填；其他情况可选 | 托盘号/包件号；引用对应包件，不使用货物类型代码代替。 |
| `items[].unNumber` | String(6) | 条件必填 | `dangerousGoods=true` 时必填 | 格式 `UN` + 4 位数字（如 `UN3268`），正则 `^UN[0-9]{4}$`。 |
| `items[].properShippingName` | String(70) | 是 | 每条危险品明细均必填；可由 UN 主数据代填，但提交前必须有值 | 正式运输名称（Proper Shipping Name）；最大 45 字符。 |
| `items[].adrClass` | String(10) | 是 | 每条危险品明细均必填 | ADR 类别枚举：`1`,`1.1`–`1.6`,`2.1`,`2.2`,`2.3`,`3`,`4.1`,`4.2`,`4.3`,`5.1`,`5.2`,`6.1`,`6.2`,`7`,`8`,`9`；按类别字典校验。 |
| `items[].subsidiaryRiskClass` | String(10) | 条件必填 | UN 条目存在副危险类别时必填；否则可选 | 与 `adrClass` 使用同一 ADR 类别字典。 |
| `items[].packingGroup` | String(4) | 条件必填 | UN 条目适用包装等级时必填；不适用时可选 | `I`,`II`,`III`,`NA`。 |
| `items[].packageCode` | String(6) | 条件必填 | 适用法规或下单规则要求包装代码时必填；否则可选 | 按包装代码字典校验；不得用托盘类型替代。 |
| `items[].numberOfPackages` | Integer，最多 15 位 | 是 | 每条危险品申报均必填 | 正整数 `1..999999999999999`；目标接口有更低上限时拒绝并提示，不截断。 |
| `items[].grossWeightKg` | Decimal(18,3) | 是 | 每条危险品申报均必填 | `>=0`，单位 kg；目标接口长度/精度另行校验。不得用危险品分数代替重量/体积。 |
| `items[].quantityType` | String(16) | 条件必填 | `quantityValue` 有值时必填；数量申报规则要求时必填 | `GROSS_WEIGHT`,`NET_WEIGHT`,`VOLUME`；对应数量代码 `PBT`,`PNT`,`LTR`。 |
| `items[].quantityUnit` | String(3) | 条件必填 | `quantityValue` 有值时必填 | `KG`,`LTR`。`GROSS_WEIGHT` / `NET_WEIGHT` 只允许 `KG`；`VOLUME` 只允许 `LTR`。 |
| `items[].quantityValue` | Decimal(18,3) | 条件必填 | 下单规则要求申报数量时必填 | `>=0`；单位由 `quantityUnit` 指定。不得用危险品分数代替重量/体积。 |
| `items[].environmentallyHazardous` | Boolean | 是 | 每条危险品明细均须明确给出 | `true`,`false`。 |
| `items[].transportRegulation` | String(24) | 是 | 每条危险品明细均必填 | `FULLY_REGULATED`,`LQ`,`EQ`,`SP188`,`SP289`,`OTHER_EXEMPTION`。用于区分监管/豁免情形；`SP188`、`SP289` 不得直接等同 `LQ`、`EQ`。 |
| `items[].flashPointCelsius` | Decimal(6,2) | 条件必填 | UN 条目或下单规则要求闪点时必填；否则可选 | 单位 °C；提交前按目标接口格式校验有符号数和小数精度。 |
| `items[].tunnelCode` | String(6) | 条件必填 | 适用下单规则要求隧道代码时必填；不适用时按接口约定省略或传 `-` | ADR 隧道代码字典：`B`,`B1000C`,`B/D`,`B/E`,`C`,`C5000D`,`C/D`,`C/E`,`D`,`D/E`,`E`,`-`；最大 6 字符。`-` 表示一般不受隧道限制；`B1000C`、`C5000D` 涉及 1 类爆炸品净爆炸质量条件。按适用 ADR 版本校验。 |
| `items[].marinePollutant` | Boolean | 条件必填 | 海洋污染物属性适用或下单规则要求明确该标志时必填；否则可选 | `true`,`false`。 |
| `items[].marinePollutantName` | String(70) | 条件必填 | `marinePollutant=true` 且规则要求名称时必填 | 自由文本，最大 70 字符。 |
| `items[].emptyContainer` | Boolean | 条件必填 | 按空容器规则申报时必填；其他情况可选 | `true`,`false`。 |
| `items[].waste` | Boolean | 条件必填 | 按废弃物规则申报时必填；其他情况可选 | `true`,`false`。 |
| `items[].netExplosiveMassKg` | Decimal(18,3) | 条件必填 | ADR Class 1 时必填；其他类别不传 | `>=0`，单位 kg。 |

> `FULLY_REGULATED/LQ/EQ/SP188/SP289` 为我方统一枚举；各枚举的资格判断及运输申报规则按对应法规和服务配置执行。
### 3.4 文件引用字段

增加可选 `documents[]`，与危险品明细并列。JD 接口接收安全文件引用，不在主下单 JSON 长期内嵌 Base64；GEODIS adapter 如确认支持，可根据 `documentRef` 读取文件并生成其 `pieceJointe`。DHL DGD/IMDG 当前按邮件流程交付，文件引用可先生成待交付状态/作业记录，不自动外发邮件。

| 新增字段 | 类型/最大长度 | 必填规则 | 枚举/校验 |
|---|---|---|---|
| `documents[]` | Array<Object> | 可选；仅在服务商/法规要求文件时提供 | 文件条目可多条。 |
| `documents[].documentType` | String(16) | 每个文件必填 | 第一阶段建议 `DGD`,`IMDG`,`OTHER`；`SDS`,`MSDS`,`FDS`,`UN38_3` 属商品级合规资料，是否纳入本接口不在本次默认范围，需单独确认。 |
| `documents[].documentRef` | String(128) | 每个文件必填 | 指向受控文件存储中的文件，不传永久公开 URL。 |
| `documents[].fileName` | String(255) | 每个文件必填 | 保留业务文件名；传承运商时如需改名，由适配器生成合规名称。 |
| `documents[].mimeType` | String(128) | 每个文件必填 | 标准 MIME type；允许值/格式由上传服务校验。 |
| `documents[].scopeType` | String(16) | 每个文件必填 | `SHIPMENT`,`PACKAGE`；`PRODUCT` 文件通过商品主数据管理，不在当前下单接口重复上传。 |
| `documents[].scopeRef` | String(128) | `scopeType=PACKAGE` 时必填；`SHIPMENT` 可选 | 运单或包件引用。 |
| `documents[].visibleToConsignee` | Boolean | 可选，默认 `false` | `true`,`false`；映射 GEODIS `visibiliteDestinataire`（需确认具体文件模型字段）。 |

文件最大大小、扩展名、保留期、病毒扫描、权限、附件状态/回执、GEODIS Base64 结构及 DHL 邮件工作流均为接口评审前置确认项。

### 3.5 字段映射与业务规则

| 我方字段 | GEODIS 映射 | DHL Freight 映射 |
|---|---|---|
| `dangerousGoods` | 由 `listMatieresDangereuses`/申报明细推导；是否另需标志待 GEODIS 确认 | `dangerousGoods` |
| `unNumber` | `listMatieresDangereuses[].noONU`，按接口格式去 `UN` 前缀 | UN number，4 位数字 |
| `properShippingName` / `technicalName` | `nomTechnique`，目标长度/语义待确认 | Proper Shipping Name / Official technical name |
| `adrClass` / `packingGroup` | `classeADR` / `groupeEmballage` | ADR class / Packing group |
| `packageCode` / `numberOfPackages` | `codeTypeEmballage` / `nbEmballages` | Package code / Number of units |
| `quantityType` / `quantityUnit` / `quantityValue` | 映射 `PBT` / `PNT` / `LTR` 与 `poidsVolume`；运单汇总字段由 adapter 依据确认口径生成 | Quantity Measurement Qualifier / Value；另外传 Gross weight per dangerous good |
| `environmentallyHazardous` | `dangerEnv`；LQ/EQ 汇总旗标按供应商规则生成 | Environmental Hazard；按条件传 Marine pollutant 等字段 |
| `transportRegulation` | LQ/EQ 可映射对应汇总字段；SP188/SP289 映射待确认 | 映射 Limited/Excepted quantity；SP188/SP289 映射待确认 |
| `documents[]` | 仅在 GEODIS 确认 DocumentEnvoi 支持所需文件后映射 `pieceJointe` | 按 DHL 当前确认的邮件/其他渠道处理；不能仅以 booking success 作为文件送达凭证 |

业务规则：

1. 依据商品主数据取得危险品分类属性，依据出库/包装结果取得实际件数、重量、包材及包件关联。危险品识别和运输申报不能只依赖 `dangerousGoodsFlag` 或一个 UN Code。
2. 一个 SKU 可产生多条申报记录，一个包件可包含多个危险品行；按 GEODIS shipment 与 DHL piece 粒度组装和聚合。保留商品编码、运单、包件之间的追溯关系。
3. `FULLY_REGULATED/LQ/EQ/SP188/SP289` 必须区分；不推断 SP188/SP289 等同 LQ/EQ。UN3268 的已知业务口径为 Class 9，SP289 豁免时按规则判断不生成完整受监管申报，且不填 Packing Group。
4. 缺少目标服务商必填字段、商品资料冲突、重量/件数超目标 API 限制或服务商不承运时，阻断对应下单并返回字段级错误；不使用 `goodsDescription`、ADR score 或默认值代替。
5. 不再采用“危险品重量小于 1 kg 就传 1000”的旧会议建议，直到单位、代码口径和供应商规则经书面确认。
6. 记录字段来源、单位、规则版本、目标 service product、请求/响应关联 ID 及文件交付状态；日志不得存放 Base64 正文、令牌或敏感附件内容。

## 4. 范围、兼容与非目标

### 本期建议范围

- 增加运单级危险品申报对象、申报明细及验证规则。
- 支持商品、包件/托盘、运单引用关系。
- 增加可选运单文件引用能力，先覆盖 DGD/IMDG 文件元数据及状态追踪；实际 GEODIS/DHL 传输通道经承运商确认后实施。
- 增加 GEODIS、DHL 适配映射及按服务产品维护危险品能力限制。

### 非本接口直接改造范围

- 不在本 BRD 内新增或改造商品创建/商品查询危险品字段；依赖商品主数据提供并核实所需分类数据。
- 不在下单接口内新增 UN38.3/SDS/MSDS 商品资料强制上传；沿用商品级资料治理专题另行评审。
- 不以该接口替代 ADR 文件生成、标签生成或容器 ADR 分数计算。
- 不自动发送外部邮件，特别是不自动向 DHL 客服发送 DGD/IMDG，除非另有经批准的集成设计。
- 不改变既有普货请求行为及现有承运商服务能力规则。

## 5. 验收标准

1. 未携带 `dangerousGoodsDeclaration` 的现有普货请求在兼容期保持原行为。
2. `dangerousGoods=true` 但 `items` 为空或缺少必填申报数据时，接口返回可定位至字段/商品/包件的错误，不调用承运商下单。
3. `dangerousGoods=false` 时不生成危险品明细，不因液体、粉末、磁性或 ADR score 单独推断为危险品。
4. 同一票多个 UN、多个 SKU、多个包裹能保留来源关联，并按目标服务商粒度生成 GEODIS/DHL 对应报文。
5. GEODIS 和 DHL 的长度、枚举、单位、服务限制分别校验；目标端不支持的字段不会被静默截断或映射到错误字段。
6. LQ、EQ、SP188、SP289 有独立识别和预期输出；未得到承运商映射确认前，SP188/SP289 不按 LQ/EQ 下单。
7. 文件引用可追溯文件类型、运单/包件关联、可见性和交付状态；系统能区分“已生成文件/已上传/已发送/承运商已接收”。
8. 普货、完全受监管危险品、LQ、EQ、UN3268 豁免/非豁免、多 UN、多包裹、字段缺失、重量单位边界、目标服务不支持等场景通过 UAT。

## 6. 待评审/待确认

1. GEODIS 当前下单操作与泛型模型对 `noONU`、`classeADR` 的长度定义不同；最终限制、字符集和接口版本由 GEODIS 确认。
2. GEODIS `nomTechnique` 是否等于 Proper Shipping Name；每行 `poidsVolume`/`codeQuantite`、包装数量和 shipment/UMG 聚合口径及 LQ/EQ 汇总计算规则。
3. DHL 手册中的 M/C/O 规则对我方实际购买的国家、线路、产品代码如何生效；Tunnel code 是否对所有 DG 记录必填；特殊类别禁运和例外清单版本。
4. SP188、SP289、UN3268 豁免如何向两家承运商表达，何时要传 Dangerous Goods segment、包装标识或运输文件。
5. 商品主数据当前字段与可用 DTO：`dangerousGoodsFlag`、`dangerousCode`、`properShippingName`、`mainDangerClass`、豁免类型、电池字段的来源/完整率；哪些数据来自 WMS 实际包装。
6. 包件/托盘在下单之前的标识来源，以及一票多包件时 GEODIS 是否能接收危险品明细与 UMG 的关联。
7. GEODIS `pieceJointe` 的完整字段 schema、文件类型/大小/格式限制、可见性和结果回执；DHL 邮件交付能否通过受控服务/接口自动化，及如何取得接收回执。
8. 新对象采用当前 API 增量兼容还是新版本路径；`request` root wrapper 与顶层示例不一致的问题。
9. 字段长度、数值精度、文档类型以及 carrier-specific extension 最终由 API 负责人、业务合规和承运商共同批准；本文未确认的候选值不得视为生产约束。

## 7. 来源

- JD iOpen：卡派下单标准接口 `/truckDelivery/placeOrder`，文档更新时间 2025-05-23。
- GEODIS：`POST /api/wsclient/enregistrement-envois`，API Developer Guide `2026.01.2`；Dangerous Goods 与 `DocumentEnvoi` 模型截图。
- DHL Freight Shipment Booking API：用户提供的结构字段文本 `C:/Users/aspir/.codex/attachments/6ca0764e-c86c-4eda-9d31-6693679de63a/已粘贴的文本.txt`；DHL Freight Product Manual：用户提供的 Dangerous Goods 页面截图及 `2026 R06_4` 手册字段，用于对照限制差异。
- UNECE：[《ADR 2025》](https://unece.org/adr-2025-files)，第 8.6.3–8.6.4 节（隧道限制代码及整票运输单元限制规则）。
- 本地依据：`cases/hazmat/dg-system-operations-20260921/商品创建接口危险品字段核对-20260929.md`、`对话记录/2026-11-02-iFOP商品查询接口UN码电池净重.md`、`Meeting-Summary-2026-08-17-GEODIS-危险品重量与Manifest.md`。

## 8. 版本记录

| 版本 | 日期 | 变更 |
|---|---|---|
| V0.1 | 2026-11-11 | 初稿：比较 GEODIS、DHL Dangerous Goods 与 JD 现有卡派接口，并提出我方字段建议。 |
| V0.2 | 2026-11-11 | 根据 DHL Shipment Booking API 完整字段结构更新层级：Shipment `dangerousGoods` + `pieces[].dangerousGoods[]`；补充 DHL 外层 Shipment/piece 限制、DG 字段精确限制及其与 Product Manual 的差异。 |
| V0.3 | 2026-11-11 | 明确 `tunnelCode` 长度约束及 ADR 隧道代码候选集。 |
| V0.4 | 2026-11-11 | 按最终字段清单增加“是否必填”“条件必填”列，整理字段必填状态、触发条件及校验说明。 |

## 9. 尚未确认字段的下发逻辑（讨论稿）

下单时只为危险品 SKU 生成 `dangerousGoodsDeclaration.items[]`。字段由商品危险品主数据、实际打包结果和订单数量共同形成；同一 SKU 若运输标准或实际包装不同，应拆成不同申报明细。普通货不进入危险品明细。必填数据未知时暂缓危险品下单并返回缺失项，不以默认值代替。

| 字段 | 建议来源与下发逻辑 |
|---|---|
| 包装类型（`packageCode`） | 从实际打包结果取得危险品外包装代码；按对应包件下发。它表示包装代码，不表示托盘/运输单元类型，也不表示包装等级。适用规则或下单要求该字段时必须有值；不同包件包装代码不同时拆分明细。 |
| SKU 单位净重 | 从危险品 SKU 主数据取得单个销售单位内危险品净含量。数量规则要求申报净重时，按“SKU 单位净重 × 订单 SKU 数量”计算 `quantityValue`；这不是危险品包件数。 |
| SKU 单位净重单位 | 与 SKU 单位净重一起维护并下发；重量使用 `KG`，体积使用 `LTR`，须与 `quantityType` 一致。需要单位换算时按明确换算规则转换，不猜测单位。 |
| 运输标准（`transportRegulation`） | 按该 SKU/批次在本次运输条件下的已审核合规判定填写。不得只凭 UN 号推断豁免；同一 SKU 若有不同判定，分成不同申报明细。 |
| ADR 隧道代码（`tunnelCode`） | 依据适用 ADR 版本及 UN 条目主数据取得；只在 ADR 道路运输且申报/下单规则要求时下发。缺少应有代码时拦截并报缺失；`-` 仅表示已确认不受隧道限制，不能用作未知值。 |
| 是否海洋污染物（`marinePollutant`） | 依据危险品主数据中的海洋污染物判定；海运适用或下单规则要求时下发。只有确认不属于时才传 `false`；属性未知时不默认 `false`，应补齐判定后再下发。 |

以上为建议逻辑，字段数据源、下单拦截规则及具体服务是否要求这些字段仍待业务确认。

