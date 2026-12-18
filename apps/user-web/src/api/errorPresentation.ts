export type ErrorPresentation = { title: string; message: string; disposition?: 'deferred' }
type Presenter = (error: unknown) => ErrorPresentation | undefined
let presenter: Presenter | undefined
export function registerApiErrorPresenter(value: Presenter) { presenter = value }
export function apiErrorPresentation(error: unknown) { return presenter?.(error) }
