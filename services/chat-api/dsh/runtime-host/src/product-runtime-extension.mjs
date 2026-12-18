// Distribution-owned middleware uses official APIs without modifying DSH packages.
import {pathToFileURL} from 'node:url'

export async function installProductRuntimeExtension(ctx, options) {
  const source=process.env.MOVO_RUNTIME_EXTENSION_MODULE
  if(!source)return undefined
  const module=await import(source.startsWith('file:')?source:pathToFileURL(source).href)
  if(typeof module.install!=='function')throw new Error('Runtime extension must export install')
  return await module.install(ctx,options)
}
