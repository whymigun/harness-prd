# Harness

面向产品经理的 AI 需求工程工作台：**结构化需求表单 → AI 澄清对话 → PRD / 接口文档 / 提示词套件**。

所有生成严格遵循「仅使用用户明确提供的信息」——缺失信息统一标注「待确认」，不编造业务事实与技术选型。

## 核心功能

- **结构化需求表单**：问卷配置驱动（`backend/core/questions_config.json`），字段校验后得到结构化摘要
- **AI 澄清对话**：SSE 流式对话；会话内容可回填至结构化摘要（带 Diff 确认门控）
- **PRD 生成**
  - 单智能体：摘要直出完整 PRD（`/generate-prd-from-summary-stream`）
  - 双智能体：Writer 生成初稿 → Review 审核（章节完整性 / 描述清晰度 / 约束合理性）→ 有问题自动重写（≤ 2 轮），前端实时展示 `writing / reviewing / rewriting / done` 阶段（`/generate-prd-dual-agent-stream`）
- **接口文档生成**：先 RAG 检索规范与历史示例并展示命中，用户确认后流式生成
- **提示词套件生成、文档优化**

## 技术栈

| 层 | 选型 |
| --- | --- |
| 前端 | React 19 + TypeScript(strict) + Vite + Tailwind CSS，fetch ReadableStream 消费 SSE |
| 后端 | FastAPI + Pydantic v2 + LangChain（Anthropic / OpenAI 兼容网关），SSE 流式输出 |
| 生成规范 | `skills/prd-generator/`：生成指令 + PRD 模板 + 写作规则 + 字段 schema，后端作为 prompt 资源加载 |

## 目录结构

```
backend/            FastAPI 服务
  api/              HTTP 路由（conversation、config）与请求 schema
  services/         生成逻辑（conversation / document）、prompt 模板、LLM 工厂
  core/             配置、问卷定义、RAG 语料（api_docs_corpus.json）
  models/           Pydantic 模型
  requirements.txt  Python 依赖
frontend/           React 前端
  src/App.tsx       经典对话 + 文档流程入口
  src/AppV2.tsx     结构化表单 V2 流程（含双智能体 PRD 生成阶段展示）
  src/services/     API / SSE 客户端
  src/components/   表单、对话、文档审阅、RAG 命中面板等
skills/             PRD 生成技能包（模板 / 规则 / schema）
docs/               设计文档
```

## 快速开始

### 后端（需 Python 3.11+）

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate        # Windows；macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # 填入 API Key（见下）
uvicorn main:app --reload --port 8000
```

服务启动后：健康检查 `http://localhost:8000/`，交互式文档 `http://localhost:8000/docs`。

### 前端（需 Node.js 18+）

```bash
cd frontend
npm install
npm run dev                   # http://localhost:5173
```

前端 `/api` 请求经 Vite 代理转发至 `http://127.0.0.1:8000`（见 `frontend/vite.config.ts`），跨域由后端 `CORS_ORIGINS` 控制。

### 环境变量（backend/.env）

| 变量 | 说明 |
| --- | --- |
| `ANTHROPIC_API_KEY` | Anthropic 密钥（默认提供方为 anthropic） |
| `OPENAI_API_KEY` / `OPENAI_BASE_URL` | OpenAI 兼容网关密钥与地址（可选） |
| `DEFAULT_LLM_PROVIDER` | 默认 LLM 提供方（`anthropic` / `openai`） |
| `DEFAULT_LLM_MODEL` | 默认模型名 |
| `CORS_ORIGINS` | 允许的前端来源，默认 `http://localhost:5173` |
| `HOST` / `PORT` | 监听地址与端口 |

> 密钥仅经环境变量注入。`backend/.env` 已被 `.gitignore` 排除，**切勿提交**；`.env.example` 只含占位符。

## API 概览（前缀 `/api/conversation`）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/questions` | 获取结构化问卷配置 |
| POST | `/start-stream` | 对话开场（SSE） |
| POST | `/start-clarification-stream` | 基于表单启动澄清对话（SSE） |
| POST | `/continue-stream` | 继续对话（SSE） |
| POST | `/generate-prd-stream` | 经典流程 PRD 生成（SSE） |
| POST | `/generate-prd-from-summary-stream` | 摘要直出 PRD，单智能体（SSE） |
| POST | `/generate-prd-dual-agent-stream` | 双智能体 PRD，阶段事件 + 流式正文（SSE） |
| POST | `/generate-api-docs-stream` | 接口文档生成（SSE） |
| POST | `/generate-prompts-stream` | 提示词套件生成（SSE） |
| POST | `/optimize-document-stream` | 文档优化（SSE） |
| POST | `/sync-summary-from-conversation` | 会话回填结构化摘要（返回 Diff） |
| POST | `/retrieve-api-docs-rag` | 接口文档 RAG 检索 |
| POST | `/summary`、`/documents/generate`，GET `/documents` | 占位接口（当前返回 501） |

`/api/config` 路由当前为空占位。

## 许可证

本项目采用 [GNU General Public License v3.0](LICENSE)（GPL-3.0）。
