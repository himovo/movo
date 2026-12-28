export type ChatDocumentKind = 'pdf' | 'docx' | 'ppt' | 'pptx' | 'md' | 'html' | 'xlsx' | 'presentation_preview_bundle'

export interface PendingDocument {
  file: File
  kind: ChatDocumentKind
  uploaded?: import('../../api/chat').UploadedDocument
  uploadPromise?: Promise<import('../../api/chat').UploadedDocument>
}

export interface DocumentInfo {
  workspacePreview?: { sessionId: string; taskId: string; path: string; kind: 'html' | 'markdown' | 'image' }
  local_only?: boolean
  image_model_id?: string
  id?: string
  type: 'pdf' | 'doc' | 'docx' | 'xls' | 'xlsx' | 'xlsm' | 'ppt' | 'pptx' | 'md' | 'txt' | 'csv' | 'tsv' | 'mp4' | 'webm' | 'mov' | 'm4v' | 'video' | 'svg' | 'html' | 'presentation_preview_bundle' | 'generic'
  url: string
  relative_path?: string
  filename?: string
  title?: string
  object_path?: string
  local_session_id?: string
  local_artifact_id?: string
  signed_url?: string
  content_type?: string
  size?: number
  bundle?: Record<string, any>
}
