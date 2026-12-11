/**
 * Compile-time constants that scripts/build.mjs injects with esbuild `define`.
 * Runs in: nowhere (type declarations only).
 * Must never: hold runtime values; the build replaces each name with a literal.
 * Shared with: background/service-worker.ts, ui/options.ts.
 */

/** Extension version read from src/manifest.json at build time, so fallbacks never drift from the manifest. */
declare const __RM_VERSION__: string;
