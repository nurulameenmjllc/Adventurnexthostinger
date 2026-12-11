/**
 * Build stamp: the commit this bundle was built from and when.
 *
 * The two values below are placeholders. `scripts/postbuild.mjs` replaces the
 * tokens in the built Worker bundle (`dist/trailhead/index.js`) with the real
 * commit SHA and build time, so a deployed Worker can report exactly which
 * commit it is running. Stamping the built file — rather than a source file or
 * a bundler define — keeps the repository clean and cannot be skipped by a
 * bundler that does not apply the substitution.
 *
 * The tokens survive in `vite dev`, where no build step has run. `npm run
 * check:build` refuses to pass while they are still present, so a placeholder
 * can never reach a deployment.
 */
export const BUILD_SHA: string = '__BUILD_SHA__'
export const BUILD_TIME: string = '__BUILD_TIME__'
