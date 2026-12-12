// AGENDLy Service Worker
// Origin: evolved from the initial Workbox 7.4.0 static-asset SW (commit c3ebd64).
// Security policy: caches ONLY public immutable hashed /assets/* and public PWA icons/manifest.
// Never caches Supabase API calls, auth tokens, sessions, personal data, or authenticated HTML pages.

const CACHE_VERSION = "v2";
const STATIC_CACHE = `agendly-static-${CACHE_VERSION}`;
const PWA_ASSETS_CACHE = `agendly-pwa-${CACHE_VERSION}`;
const ACTIVE_CACHES = new Set([STATIC_CACHE, PWA_ASSETS_CACHE]);

const MAX_STATIC_ENTRIES = 100;
const HASHED_ASSET_RE =
  /^\/assets\/[^/]+-[a-zA-Z0-9_-]{8,}\.(js|css|woff2?|png|jpe?g|webp|avif|svg)$/;
const PWA_PUBLIC_PATHS = new Set([
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/favicon.ico",
]);

const OFFLINE_HTML = `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="theme-color" content="#2b1b3d" />
    <title>AGENDLY - Sem conexão</title>
    <style>
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        padding: 1.5rem;
        background: #f3eee4;
        color: #2b1b3d;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      .card {
        max-width: 24rem;
        width: 100%;
        background: #fffdf9;
        border: 1px solid #dfd7c8;
        border-radius: 1rem;
        padding: 2rem 1.5rem;
        text-align: center;
        box-shadow: 0 8px 24px rgba(43, 27, 61, 0.06);
      }
      h1 {
        margin: 0 0 0.5rem;
        font-size: 1.35rem;
        font-weight: 700;
      }
      p {
        margin: 0 0 1.5rem;
        font-size: 0.95rem;
        line-height: 1.5;
        color: #5b4d6a;
      }
      button {
        border: 0;
        border-radius: 0.625rem;
        padding: 0.7rem 1.25rem;
        font-size: 0.9rem;
        font-weight: 600;
        background: #2b1b3d;
        color: #f3eee4;
        cursor: pointer;
      }
    </style>
  </head>
  <body>
    <main class="card">
      <h1>Você está sem conexão</h1>
      <p>Conecte-se à internet para carregar seus agendamentos e dados atualizados no AGENDLy.</p>
      <button type="button" onclick="location.reload()">Tentar novamente</button>
    </main>
  </body>
</html>`;

function isCacheablePublicResponse(response) {
  if (!response || !response.ok || response.status !== 200) return false;
  if (response.type !== "basic") return false;
  if (response.headers.has("set-cookie")) return false;
  const cacheControl = (response.headers.get("cache-control") || "").toLowerCase();
  if (
    cacheControl.includes("no-store") ||
    cacheControl.includes("no-cache") ||
    cacheControl.includes("private")
  ) {
    return false;
  }
  return true;
}

async function pruneCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  const excess = keys.length - maxEntries;
  if (excess <= 0) return;
  await Promise.all(keys.slice(0, excess).map((req) => cache.delete(req)));
}

async function cacheFirstHashedAsset(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (isCacheablePublicResponse(response)) {
    await cache.put(request, response.clone());
    await pruneCache(STATIC_CACHE, MAX_STATIC_ENTRIES);
  }
  return response;
}

function staleWhileRevalidatePwaAsset(request, event) {
  const networkPromise = (async () => {
    const cache = await caches.open(PWA_ASSETS_CACHE);
    const response = await fetch(request);

    if (isCacheablePublicResponse(response)) {
      await cache.put(request, response.clone());
    }

    return response;
  })();

  // Registra o trabalho em segundo plano imediatamente,
  // enquanto o evento fetch ainda está sendo despachado.
  event.waitUntil(networkPromise.then(() => undefined).catch(() => undefined));

  return (async () => {
    const cache = await caches.open(PWA_ASSETS_CACHE);
    const cached = await cache.match(request);

    if (cached) return cached;

    try {
      return await networkPromise;
    } catch {
      return new Response("", {
        status: 504,
        statusText: "Gateway Timeout",
      });
    }
  })();
}

async function handleNavigation(request) {
  try {
    return await fetch(request);
  } catch {
    return new Response(OFFLINE_HTML, {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(PWA_ASSETS_CACHE);
      await Promise.allSettled(
        Array.from(PWA_PUBLIC_PATHS).map(async (path) => {
          const response = await fetch(new Request(path, { cache: "reload" }));
          if (isCacheablePublicResponse(response)) {
            await cache.put(path, response);
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const cacheNames = await caches.keys();
      await Promise.all(
        cacheNames
          .filter(
            (name) =>
              (name.startsWith("agendly-") || name.startsWith("workbox-")) &&
              !ACTIVE_CACHES.has(name),
          )
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  if (request.headers.has("authorization")) return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(handleNavigation(request));
    return;
  }

  if (
    HASHED_ASSET_RE.test(url.pathname) &&
    (!request.destination || ["script", "style", "font", "image"].includes(request.destination))
  ) {
    event.respondWith(cacheFirstHashedAsset(request));
    return;
  }

  if (PWA_PUBLIC_PATHS.has(url.pathname)) {
    event.respondWith(staleWhileRevalidatePwaAsset(request, event));
  }
});
