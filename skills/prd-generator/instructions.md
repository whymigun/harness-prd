# PRD 生成流程

生成前必须读取并遵循以下文件，本文只描述流程，具体规范以 references 为准：

- `references/field-schema.json`：输入字段、类型与必填项
- `references/prd-template.md`：六章输出结构与表格形态
- `references/writing-rules.md`：写作约束（结构化表达、去重、假设标注、禁止编造等）

## 1. 校验输入

- 输入按 `field-schema.json` 校验：5 个必填字段（product_name、product_goal、target_users、platform、mvp_features）齐备且非空
- 类型校验：target_users 允许 string 或 string[]，其余字段类型与 schema 一致
- 校验失败时：列出具体缺失或类型错误的字段并停止，不猜测必填项内容，不进入后续步骤
- 可选字段缺失不阻断生成，按 `writing-rules.md`「缺失信息处理」继续

## 2. 归一化需求

- 将表单字段与对话补充信息合并为统一需求视图，重复内容合并
- 事实（用户明确提供）与推断（需要补全）分开标记，冲突按 `writing-rules.md` 处理
- 结构映射：product_goal / target_users / platform → 第 1 章；mvp_features → 第 2.1 节；v2_features → 第 2.2 节；ui_pages → 第 3 章；technical_constraints → 第 4 章
- 无来源依据的内容不得填入，留待「假设」标注或占位处理

## 3. 按模板渲染章节

- 严格按 `prd-template.md` 的章节顺序、编号与表格表头输出，不增删章节
- 每章仅使用归一化后的需求数据填充，推断内容按 `writing-rules.md` 标注「假设」或「建议」
- 单次输出完整 Markdown 文档（从一级标题开始），不附加解释性前后缀

## 4. 生成后质量检查

逐项自检，任一项不通过先修正再输出：

- 字段覆盖：5 个必填字段均有对应内容，无遗漏
- 章节完整：六章齐全、编号顺序正确，空章节以占位说明而非删除
- 去重：同一信息只在一处完整表述，其他位置引用编号
- 标注合规：全部推断内容带「假设 / 建议」标注，无编造业务信息与具体数值
- 一致性：功能编号（F1、F2…）与术语全文统一，「在范围内」与「不在范围内」无矛盾
- 输出形态：纯 Markdown 文档，无前言后语，未被代码围栏整体包裹
