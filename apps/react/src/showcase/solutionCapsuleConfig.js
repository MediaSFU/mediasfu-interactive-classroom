// Standalone builds use their own same-origin backend. Vite proxies this path
// during development; a production host can route `/v1` to the bundled server.
export const SOLUTION_CAPSULE_API_BASE = '';

// The SDK receives this shape only as an in-memory transport placeholder. The
// server-side proxy owns the real short-lived room authority.
export const SOLUTION_CAPSULE_SDK_PLACEHOLDER = Object.freeze({
  apiUserName: 'solution-capsule',
  apiKey: 'solution-capsule-placeholder',
});

export default SOLUTION_CAPSULE_API_BASE;
