import { useEffect, useRef } from 'react'

import type { ChatMessage } from '../types'
import MarkdownContent from './MarkdownContent'

interface MessageListProps {
  messages: ChatMessage[]
  className?: string
}

export default function MessageList({ messages, className = '' }: MessageListProps) {
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = containerRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages])

  const visibleMessages = messages.filter((message) => message.role !== 'system')

  return (
    <div
      ref={containerRef}
      role="log"
      aria-live="polite"
      className={`h-full overflow-y-auto ${className}`}
    >
      <div className="space-y-4 px-4 py-4">
        {visibleMessages.map((message, index) => {
          const isUser = message.role === 'user'
          return (
            <div
              key={index}
              className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
            >
              {isUser ? (
                <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-primary-600 px-4 py-2.5 text-sm leading-relaxed text-white">
                  {message.content}
                </div>
              ) : (
                <div className="max-w-[85%] rounded-2xl rounded-bl-sm border border-slate-200 bg-white px-4 py-2.5 shadow-sm">
                  <MarkdownContent content={message.content} />
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
