/** Convert DSH durable image references to provider-ready blocks at dispatch. */
export async function materializeModelImages(messages, attachments, allowImages = false, transfer) {
  const output = []
  for (const message of messages) {
    if (!Array.isArray(message?.content) || !message.content.some(block => block?.type === 'image' || block?.type === 'tool-result')) {
      output.push(message)
      continue
    }
    const content = []
    for (const block of message.content) {
      if (block?.type === 'tool-result' && Array.isArray(block.content)) {
        const [result] = await materializeModelImages([block], attachments, allowImages, transfer)
        content.push(result)
        continue
      }
      if (block?.type !== 'image') {
        content.push(block)
        continue
      }
      if (!allowImages) throw new Error('selected model is not configured for visual input')
      if (!attachments) throw new Error('DSH image storage is unavailable')
      const cached = transfer?.lookup(block.attachment)
      if (cached) {
        content.push({ type: 'image_url', image_url: { url: cached } })
        continue
      }
      const stored = await attachments.readImage(block.attachment)
      const mediaType = stored.ref.mediaType
      const url = `data:${mediaType};base64,${Buffer.from(stored.data).toString('base64')}`
      transfer?.record(block.attachment, url)
      content.push({
        type: 'image_url',
        image_url: { url },
      })
    }
    output.push({ ...message, content })
  }
  return output
}
