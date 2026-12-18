export const name = 'windows-cua-guidance'
export const inject = ['systemPrompt']

export function apply(ctx) {
  return ctx.systemPrompt.section({
    name: 'desktop:windows-cua',
    order: 1,
    text: `Windows desktop interaction:
Follow the current CUA bridge and capabilities. Await getApp and getWindow, retaining their handles when supported. Request app access separately from actions. If access is denied, dismissed or times out, stop and explain what happened; never bypass or automatically repeat the request.
For an identified control prefer its advertised semantic action (Invoke for a button, setValue for an editable field when replacing the value is intended). Respect explicitly requested test methods. Use a fresh observation of the same window and confirm focus before typing. For visual checks use inspect(await win.getScreenshot()) when image input is available.
A dispatched event is not proof of success. Verify the intended change with a fresh control read or screenshot; allow for delayed updates. On a stale snapshot refresh the target. If an action clearly had no effect, try a different supported method only when safe. Never replay an uncertain side effect. Use system input only if explicitly available and authorized through the native approval flow, with the intended foreground target verified. Otherwise report the specific limitation.`,
  })
}
