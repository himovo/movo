const key = 'movo-admin-setup-completed';

export function readSetupCompleted(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

export function rememberSetupCompleted(completed: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    if (completed) window.localStorage.setItem(key, '1');
    else window.localStorage.removeItem(key);
  } catch {
    // Storage restrictions must not prevent a fresh server status from loading.
  }
}
