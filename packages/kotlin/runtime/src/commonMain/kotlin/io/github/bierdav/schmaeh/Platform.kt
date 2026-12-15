package io.github.bierdav.schmaeh

/**
 * Whether the client revalidates `release.json` itself with `If-None-Match`. Browsers do not:
 * the header is not CORS-safelisted and would force a preflight, so the browser's HTTP cache
 * revalidates instead (as with the npm client).
 */
internal expect val sendsIfNoneMatch: Boolean
