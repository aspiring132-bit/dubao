# UPS Production Postman setup — UN3268

## Import

Import both JSON files into Postman and select `UPS Production - UN3268 (Fill Before Use)`. This is configured for UPS production (`https://onlinetools.ups.com/api`), not CIE.

## Authentication

The collection uses Bearer token auth through `{{access_token}}`. The OAuth token URL is `https://onlinetools.ups.com/security/v1/oauth/token`. Fill `client_id` and `client_secret` only in Postman's local/current values, obtain a production OAuth client-credentials token, then enter it as `access_token`. The supplied files contain no credentials.

## Prefilled from your existing UPS shipment request

Shipper account `V559V1`, sender Peter / `ping.cao1@jd.com`, sender phone and UK origin, recipient Thomas Hughes / Amazon marketplace email and UK destination, UPS service `11` (Expedited), ADR/Ground, package type `02`, and the prior outer-package weight/dimensions are prefilled from the payload you supplied. The postcode non-breaking space has been normalized to a regular space. The two StateProvinceCode fields are omitted because this GB shipment does not use them.

The sample outer package dimensions (`51.0 x 36.7 x 30.3 cm`) and gross weight (`20.795 kg`) came from the previous DJI Power Auro 2000 Elite shipment, not the FH3R8M108T-N1840-W capacitor. They are retained only as test fixture values and are not verified for this product. The 38.3 report shows individual sample masses around 20.8 g; the one-unit DG quantity is prefilled as `0.0208 KG` as an approximate example, not a verified shipment quantity. Confirm product count, net DG quantity, actual outer package gross weight and dimensions before any real booking.

## Requests and order

1. **Chemical Reference Data** — queries UN3268 using `SAFETY DEVICES, electrically initiated` and your UPS shipper number. A Postman test script will save `ChemicalRecordIdentifier` into the active environment if that key is present in the response. If the response does not expose it, inspect the response and populate the value before proceeding. The identifier `1` from your old UN3480 sample must not be reused.
2. **Acceptance Audit Pre-check** — uses the prefilled lane/service/weight and UN3268 data. `CommodityRegulatedLevelCode=FR` is carried over as the initial fully-regulated scenario from your existing payload; confirm it against the UPS lookup and DG team before use. Tunnel code `(E)` is included for the sample ADR lane.
3. **Ship** — uses the official direct UPS request structure with package-level `PackageServiceOptions.HazMat` as an object, per the current UPS Shipping API schema. Your supplied working payload uses a HazMat array; this was normalized for the direct UPS Ship API request. `ClassDivisionNumber` is correctly spelled without the trailing space in your sample key. Packing-group fields are omitted per the UPS helpdesk reply.

## Production safety gate

Ship creates a real production shipment/label; it is not a dry-run. It is blocked unless BOTH environment values are explicitly set:
- `allow_live_ship=YES_CREATE_PRODUCTION_SHIPMENT`
- `confirm_target_package_data=FH3R8M108T-N1840-W_ACTUAL_PACKING_VERIFIED`

Only set the second value after confirming this target product's actual package data. The SDS has conflicting transport details (it lists Packing Group III while UPS advised packing group is not applicable; its proper-shipping-name and lithium-battery label wording also need supplier/UPS confirmation). The request follows UPS's helpdesk classification and omits the packing group; it does not resolve that SDS inconsistency.

No API request has been sent by preparing this collection.
## 2026-12-02 UPS危化字段填写口径补充

- 欧洲境内公路危险品运输对应 `RegulationSet=ADR`。UPS的 `CommodityRegulatedLevelCode`（FR/LQ/EQ/LR）是承运商申报等级，不等于内部豁免类型；SP188/SP289不得直接映射为EQ。
- `ChemicalRecordIdentifier` 应取 UPS Chemical Reference Data/UPS账户适用数据的返回值，不能固定填写`1`。具体UN3268申报记录、接受等级及包装相关字段仍待UPS接口预校验/承运商确认。
- 用户所给字段说明注明ADR场景`TransportationMode`不适用；不同API产品/版本的在线Schema可能有差异，实施时按目标Shipping API版本校验。
- 本次仅分析报文，无UPS API调用或生产下单。

## 2026-12-02 SP188等级代码补充

- SP188不是UPS `CommodityRegulatedLevelCode` 的字面枚举。UPS枚举含`LR/FR/LQ/EQ`；若具体锂电货件符合UPS轻度管制锂电池分类且所选线路/服务接受，候选值为`LR`，不是`EQ`。
- 具体UN记录、国家/邮编、服务和UPS化学参考数据仍需预校验确认，不将此候选映射泛化到所有SP188货物。

## 2026-12-02 PreCheck响应不回显等级码

- UPS官方说明PreCheck使用请求中的`ChemicalRecordIdentifier`与`CommodityRegulatedLevelCode`进行检查；响应可能只给ADRPoints、TransportCategory、TunnelRestrictionCode、ADRUnits等结果，不回显等级码。要确认实际值需查原始请求，Shipping继续沿用该预校验的等级。
- `LR`仅是UPS轻度管制锂电的候选类别，不能仅凭SP188或ADRPoints=0判定。用户提供的响应CustomerContext为`UN3268-Postman`，并非SP188电池映射的直接证据。
- 未发送API请求。

## 2026-12-02 SP188/SP286等级区分

- 不把SP188与SP286统一映射为LR。SP188锂电只有在UPS按Lightly Regulated Lithium Batteries接受时才用LR；SP286仅对符合其条件的新、未循环未充电锂离子电芯/电池在ADR下不受规章约束，满足时不因SP286而提交HazMat等级码。
- 具体UPS Shipping流程仍需按UN、起讫地、服务及UPS Chemical Reference Data/PreCheck验证。


## 2026-12-02 UPS包裹组合场景

- 普货包裹不提交HazMat记录；符合SP188且UPS按轻度管制锂电接受时填LR；UN3480不适用SP188的完全管制场景填FR并按ADR申报。
- UPS公开WorldShip规则禁止将LR锂电与FR/LQ/EQ危险品放在同一个包裹。混合订单要拆开LR与FR包裹；普货另包最稳妥。UPS公开Rating Schema每包最多3条HazMatChemicalRecord。
- 当前公开Rating schema与用户附件在TransportationMode要求/枚举上存在版本差异，落地前需按生产Shipping API版本校验。


## 2026-12-02 HazMat字段层级

- `PackageServiceOptions.HazMat`挂在包裹节点；内部`HazMatChemicalRecord`逐条描述该包裹内的危险品记录，`CommodityRegulatedLevelCode`属于ChemicalRecord。
- 同一危险品分类可按UPS记录口径汇总；普货不建HazMat记录。混合LR/FR需拆不同包裹。

## 同一包裹多个UN化学记录

同一Package只保留一个HazMat容器，在`HazMatChemicalRecord`数组中按不同UPS化学记录增加多条记录，每条各自填写UN号、ChemicalRecordIdentifier、PSN和CommodityRegulatedLevelCode。公开Rating Schema每包最多3条记录，实际同包适用性须PreCheck。

## 2026-12-02 UPS下单HazMat链路文字化

订单进入FOP后先校验SPP/商品属性；失败报错并在修正后重提，成功后按SKU危险品属性归组。普货不传HazMat；纯SP188在UPS按轻度管制接受时使用ADR/LR；完全管制用ADR/FR；混合等级分包并分别挂HazMat。LR和FR不得同包；不同UN/UPS化学记录分别放入HazMatChemicalRecord数组。

BRD待明确SPP字段、混合订单拆包规则、PreCheck与Ship顺序和重试策略。

## 2026-12-02 直连Shipping API HazMat结构纠正

- 依据本地`UPS-Production-UN3268.postman_collection.json`中的Ship请求，直连Ship结构为每个Package的`PackageServiceOptions.HazMat`下放平铺危险品字段。不要将其他Rating Schema中的`HazMatChemicalRecord[]`嵌套结构直接移植到该Ship请求。
- FR与Exception Group采用两个Package对象，分别挂FR和LR HazMat；本轮只展示结构，未提交请求。

### ChemicalRecordIdentifier补充说明（2026-12-02）
`ChemicalRecordIdentifier`是单条危险品化学记录的标识符，不是“是否有化学品”的标志，也不是UN编码或数量。多个UN化学记录分别带各自标识符。对外示例中的`1`、`2`只用于区分记录；生产取值需按目标UPS接口约定确认其赋值来源及关联规则。

### LR/FR不得同包的报文更正（2026-12-02）
同一个UN编码若对应LR与FR两种UPS申报等级，仍需按两条ChemicalRecord分别提供记录标识符；但UPS规则不允许LR与FR放在同一包裹，需拆成不同Package申报。此前将LR与FR并列在同一包裹HazMat数组的示例不适用于此场景。

### UPS询问邮件TXT样例附件（2026-12-02）
已准备三份供UPS确认的候选HazMat结构：特殊条款适用（拟LR）、不适用（拟FR）、LR/FR分Package混合shipment。样例中的业务值为占位符，未验证为可直接生产下单的完整请求。

### Outlook草稿状态（2026-12-02）
UPS危险品申报等级咨询邮件已保存为本地Outlook草稿，To为customerservice@ups.com，Cc为ssaadi@ups.com，附三份英文命名TXT样例。草稿仅供用户检查和自行发送，未发送。
