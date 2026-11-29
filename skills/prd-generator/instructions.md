# PRD 生成 Skill

根据用户填写的产品表单与对话记录，生成一份结构完整、可执行的产品需求文档（PRD）。

## 输入

- 表单信息：字段定义见 `references/field-schema.json`
- 对话记录：补充需求、范围确认与边界信息

## 流程

1. 以表单信息为需求基线，对话中已明确的信息优先于推断
2. 信息缺失时按保守假设补全，并在对应位置标注「假设」
3. 按 `references/prd-template.md` 的章节结构组织内容
4. 遵守 `references/writing-rules.md` 的写作规则

## 输出

- 完整 Markdown 文档，不附加解释性前后缀
- 直接写入文档，不输出中间产物
