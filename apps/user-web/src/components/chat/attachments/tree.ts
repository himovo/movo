export interface AttachmentLeaf {
  path: string
  size: number
  open?: () => void
  remove?: () => void
}

export interface Folder {
  name: string
  folders: Map<string, Folder>
  files: AttachmentLeaf[]
  count: number
  size: number
}

export function folderTree(files: AttachmentLeaf[]) {
  const roots = new Map<string, Folder>()
  for (const file of files) {
    const parts = file.path.split('/')
    let folders = roots
    let node: Folder | undefined
    for (const name of parts.slice(0, -1)) {
      node = folders.get(name)
      if (!node) {
        node = { name, folders: new Map(), files: [], count: 0, size: 0 }
        folders.set(name, node)
      }
      node.count++
      node.size += file.size
      folders = node.folders
    }
    node?.files.push(file)
  }
  return roots
}

export function removeFolder(node: Folder) {
  node.folders.forEach(removeFolder)
  node.files.forEach(file => file.remove?.())
}
