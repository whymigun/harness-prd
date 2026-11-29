"""表单与问题配置模型，字段与 questions_config.json 一一对应。"""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

QuestionType = Literal["text", "textarea", "select", "radio"]

Platform = Literal[
    "Web 网页",
    "移动端 H5",
    "微信小程序",
    "桌面应用（Windows / macOS）",
    "浏览器插件",
    "其他",
]

NeedLogin = Literal["需要登录", "不需要登录"]

NeedDatabase = Literal["需要数据库", "不需要数据库"]

PageCount = Literal[
    "1–3 页（单页工具或极简产品）",
    "4–8 页（小型产品）",
    "9–20 页（中型产品）",
    "20 页以上（大型产品）",
    "暂不确定",
]

PageStyle = Literal[
    "极简现代（留白、克制用色）",
    "专业商务（信息密度高、稳重）",
    "活泼友好（圆角、明快用色）",
    "科技暗色（深色底、高对比）",
    "无特别偏好",
]

DeploymentEnvironment = Literal[
    "本地 / 单机运行",
    "自有云服务器部署",
    "Serverless / 托管平台",
    "Docker 容器化",
    "暂不确定",
]


class QuestionConfig(BaseModel):
    """questions_config.json 中的单个问题。"""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    id: str = Field(min_length=1)
    label: str = Field(min_length=1)
    question: str = Field(min_length=1)
    description: str
    type: QuestionType
    required: bool
    options: list[str] | None = None

    @model_validator(mode="after")
    def _check_options(self) -> "QuestionConfig":
        if self.type in ("select", "radio"):
            if self.options is None or len(self.options) < 2:
                raise ValueError("选择题必须提供至少 2 个选项")
        elif self.options is not None:
            raise ValueError("文本题不应包含 options")
        return self


class QuestionsConfig(BaseModel):
    """整个 questions_config.json 的结构。"""

    model_config = ConfigDict(extra="forbid")

    base_questions: list[QuestionConfig]
    advanced_questions: list[QuestionConfig] = Field(default_factory=list)

    @model_validator(mode="after")
    def _check_groups(self) -> "QuestionsConfig":
        all_ids = [q.id for q in (*self.base_questions, *self.advanced_questions)]
        if len(all_ids) != len(set(all_ids)):
            raise ValueError("问题 id 不能重复")
        if any(not q.required for q in self.base_questions):
            raise ValueError("base_questions 必须全部为必填")
        if any(q.required for q in self.advanced_questions):
            raise ValueError("advanced_questions 必须全部为选填")
        return self


class FormSubmission(BaseModel):
    """表单提交体：扁平对象，key 为问题 id，value 为答案字符串。

    高级问题未回答时传空字符串；空值统一视为「未填，由 AI 推断」。
    """

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    # 基础问题（必填，非空）
    product_name: str = Field(min_length=1)
    one_liner: str = Field(min_length=1)
    problem_statement: str = Field(min_length=1)
    target_users: str = Field(min_length=1)
    core_features: str = Field(min_length=1)
    platform: Platform
    need_login: NeedLogin
    need_database: NeedDatabase
    page_count: PageCount
    page_style: PageStyle

    # 高级问题（选填，未回答为 ""）
    tech_stack: str = ""
    data_entities: str = ""
    roles_permissions: str = ""
    integrations: str = ""
    deployment_environment: DeploymentEnvironment | Literal[""] = ""
    main_flow: str = ""
    out_of_scope: str = ""
