/** Preloaded into the app server: nothing leaves this machine, and api.github.com is the fake Git host. */
const real = globalThis.fetch;
globalThis.fetch = Object.assign((input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname === "api.github.com") return real(`${process.env.UX_FAKES}/github${url.pathname}${url.search}`, init);
  if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") return Promise.reject(new Error(`Blocked request to ${url.host}`));
  return real(input, init);
}, { preconnect: real.preconnect }) as typeof fetch;
