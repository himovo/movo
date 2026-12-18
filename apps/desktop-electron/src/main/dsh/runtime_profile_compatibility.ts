export function explainRuntimeProfileError(error: unknown): Error {
  if (!(error instanceof Error)) return new Error(String(error))
  if (/modelProfile contains forbidden fields:/.test(error.message)) {
    return new Error('The connected MOVO service uses a newer DSH profile. Update the desktop app to use projects safely.', { cause: error })
  }
  return error
}
