// Settings `serve.ts backend` passes on only when the caller sets them; otherwise the backend
// keeps its own default.

export function optionalBackendEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  return {
    // T-064: the benchmark gate is shown to fail with a test parser (PARSER_IMPL=fixed).
    ...(env.E2E_PARSER_IMPL ? { PARSER_IMPL: env.E2E_PARSER_IMPL } : {}),
    // The backend image has no ImageMagick: it is run with PHOTO_TOOLS=vips.
    ...(env.PHOTO_TOOLS ? { PHOTO_TOOLS: env.PHOTO_TOOLS } : {}),
  };
}
