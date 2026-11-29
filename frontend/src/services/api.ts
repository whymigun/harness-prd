import axios from 'axios'

import type { QuestionsConfig } from '../types'

export const api = axios.create({
  baseURL: '/api',
  timeout: 15000,
})

export async function getQuestions(): Promise<QuestionsConfig> {
  const { data } = await api.get<QuestionsConfig>('/conversation/questions')
  return data
}
