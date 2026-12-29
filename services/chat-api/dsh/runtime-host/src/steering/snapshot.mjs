// Transient model chunks can shift cursors on cold resume. Reserve a disjoint
// cursor range once, scoped to the interrupted run and its native turn only.
export function recoveredTurn(gate, journal, session, run) {
  if (!run || !gate?.restored || gate.state !== 'closed') return
  if (gate.snapshot) return gate.snapshot.run === run ? gate.snapshot.events : undefined
  const last = gate.ledger.rows.at(-1)
  if (!last || last.run_id !== run) return
  const all = journal.replay(session)
  const start = all.findLastIndex(e=>e.nativeType==='turn/start')
  if (start < 0 || all[start].data.turn !== last.turn) return
  const end = all.findIndex((e,i)=>i>start && e.nativeType==='turn/end')
  if (end < 0) return
  const floor = journal.head(session)
  const events = all.slice(start,end+1).map((event,i)=>({...event,cursor:floor+i+1}))
  journal.ensureCursorFloor(session,floor+events.length)
  gate.snapshot = {run,events}
  return events
}
