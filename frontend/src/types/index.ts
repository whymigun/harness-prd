export interface QuestionConfig {
  id: string
  label: string
  question: string
  description: string
  type: 'text' | 'textarea' | 'select' | 'radio'
  required?: boolean
  options?: string[]
}

export interface QuestionsConfig {
  base_questions: QuestionConfig[]
  advanced_questions: QuestionConfig[]
}
