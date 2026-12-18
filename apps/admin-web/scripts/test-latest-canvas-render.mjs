import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import ts from 'typescript'

const source = await readFile(new URL('../src/utils/latestCanvasRender.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } })
const { createLatestCanvasRenderer } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'))
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no }); return {promise, resolve, reject} }
const tick = () => new Promise(resolve => setImmediate(resolve))

// Reversed preparation completion must never start an obsolete render.
{
  const renderer = createLatestCanvasRenderer(), first = deferred(), second = deferred(), started = []
  const a = renderer.render(1, () => first.promise)
  const b = renderer.render(1, () => second.promise)
  second.resolve(() => { started.push('latest'); return {promise:Promise.resolve(), cancel(){}} })
  await b
  first.resolve(() => { started.push('obsolete'); return {promise:Promise.resolve(), cancel(){}} })
  await a
  assert.deepEqual(started, ['latest'])
}
// Cancellation is asynchronous: new canvas writes must wait for ownership release.
{
  const renderer = createLatestCanvasRenderer(), old = deferred(), started = [], cancelled = []
  const a = renderer.render(1, async () => () => ({promise:old.promise, cancel(){cancelled.push(1)}}))
  await tick()
  const b = renderer.render(1, async () => () => { started.push('new'); return {promise:Promise.resolve(), cancel(){}} })
  await tick()
  assert.deepEqual(cancelled,[1]); assert.deepEqual(started,[])
  old.reject(Object.assign(new Error('cancelled'),{name:'RenderingCancelledException'}))
  await Promise.all([a,b]); assert.deepEqual(started,['new'])
}
// Destroy invalidates in-flight page preparation, including its delayed rejection.
{
  const renderer = createLatestCanvasRenderer(), pending = deferred()
  const a = renderer.render(1, () => pending.promise)
  await renderer.cancelAll(); pending.reject(new Error('Worker destroyed')); await a
}
// Real rendering failures remain observable; other page keys are independent.
{
  const renderer = createLatestCanvasRenderer()
  await assert.rejects(renderer.render(1,async()=>()=>({promise:Promise.reject(new Error('real failure')),cancel(){}})),/real failure/)
  const started = []
  await Promise.all([1,2].map(key=>renderer.render(key,async()=>()=>{started.push(key);return {promise:Promise.resolve(),cancel(){}}})))
  assert.deepEqual(started.sort(),[1,2])
}
console.log('latest canvas renderer: 4 concurrency regressions passed')
