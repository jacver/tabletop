// Vitest stand-in for the `cloudflare:workers` module, which only exists in
// workerd. Unit tests that import the route tree reach a server route that
// imports it; they never call the handler, so an empty `env` is enough.
export const env: Record<string, unknown> = {};
