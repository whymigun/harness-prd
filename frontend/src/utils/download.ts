/** 将文本内容作为文件下载（默认 Markdown），空内容直接跳过。 */
export function downloadFile(
  filename: string,
  content: string,
  mimeType = 'text/markdown;charset=utf-8',
): void {
  if (!content) return
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
  // 部分浏览器在 click 后才真正开始读取 Blob，延迟释放避免下载被中断
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
