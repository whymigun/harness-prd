// 与 questions_config.json 一一对应的表单类型定义。
// 选择题取值必须与 config 中 options 的文案完全一致；调整选项时需同步更新本文件。

export type QuestionType = "text" | "textarea" | "select" | "radio";

export interface QuestionConfig {
  id: string;
  label: string;
  question: string;
  description: string;
  type: QuestionType;
  required: boolean;
  /** 仅 select / radio 存在 */
  options?: string[];
}

export interface QuestionsConfig {
  base_questions: QuestionConfig[];
  advanced_questions: QuestionConfig[];
}

export type Platform =
  | "Web 网页"
  | "移动端 H5"
  | "微信小程序"
  | "桌面应用（Windows / macOS）"
  | "浏览器插件"
  | "其他";

export type NeedLogin = "需要登录" | "不需要登录";

export type NeedDatabase = "需要数据库" | "不需要数据库";

export type PageCount =
  | "1–3 页（单页工具或极简产品）"
  | "4–8 页（小型产品）"
  | "9–20 页（中型产品）"
  | "20 页以上（大型产品）"
  | "暂不确定";

export type PageStyle =
  | "极简现代（留白、克制用色）"
  | "专业商务（信息密度高、稳重）"
  | "活泼友好（圆角、明快用色）"
  | "科技暗色（深色底、高对比）"
  | "无特别偏好";

export type DeploymentEnvironment =
  | "本地 / 单机运行"
  | "自有云服务器部署"
  | "Serverless / 托管平台"
  | "Docker 容器化"
  | "暂不确定";

/** 表单提交体：17 个 key 全量提交，未回答的选填项传空字符串。 */
export interface FormSubmission {
  // 基础问题（必填，非空）
  product_name: string;
  one_liner: string;
  problem_statement: string;
  target_users: string;
  core_features: string;
  platform: Platform;
  need_login: NeedLogin;
  need_database: NeedDatabase;
  page_count: PageCount;
  page_style: PageStyle;

  // 高级问题（选填，未回答传 ""）
  tech_stack: string;
  data_entities: string;
  roles_permissions: string;
  integrations: string;
  deployment_environment: DeploymentEnvironment | "";
  main_flow: string;
  out_of_scope: string;
}

export type QuestionId = keyof FormSubmission;
