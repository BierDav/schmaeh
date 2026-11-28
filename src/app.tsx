import { createSignal, onSettled } from "solid-js";

export function App() {
  const [status, setStatus] = createSignal("Checking connection…", { ownedWrite: true });
  onSettled(() => {
    const controller = new AbortController();
    void fetch("/api/health", { signal: controller.signal }).then(
      (response) => setStatus(response.ok ? "PostgreSQL connected" : "PostgreSQL unavailable"),
      () => { if (!controller.signal.aborted) setStatus("Server unavailable"); },
    );
    return () => controller.abort();
  });

  return (
    <main>
      <header>Schmaeh <span aria-live="polite">{status()}</span></header>
      <section>
        <p class="eyebrow">Translation workspace</p>
        <h1>Translations from Git to your app.</h1>
        <p>Import your source catalog, review translations, and publish them to your application.</p>
      </section>
    </main>
  );
}
