import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, Plugin} from 'vite';

function gelvLiveSyncPlugin(buildId: string): Plugin {
  let resolvedBase = '/';
  return {
    name: 'gelv-live-sync-and-spa-fallback',
    configResolved(config) {
      resolvedBase = config.base || '/';
      if (!resolvedBase.endsWith('/')) {
        resolvedBase = `${resolvedBase}/`;
      }
    },
    generateBundle() {
      const versionPayload = JSON.stringify(
        {
          buildId,
          builtAt: new Date().toISOString(),
          base: resolvedBase,
        },
        null,
        2
      );

      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: versionPayload,
      });

      const escapedBase = JSON.stringify(resolvedBase);
      const spaFallbackHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Cache-Control" content="no-cache, no-store, must-revalidate" />
    <meta http-equiv="Pragma" content="no-cache" />
    <meta http-equiv="Expires" content="0" />
    <title>Redirecting to GELV INC Advertising...</title>
    <script>
      (function () {
        var base = ${escapedBase};
        var normalizedBase = base === '/' ? '/' : base.replace(/\\/+$/, '') + '/';
        var loc = window.location;
        var relPath = loc.pathname;
        if (normalizedBase !== '/' && relPath.indexOf(normalizedBase) === 0) {
          relPath = '/' + relPath.slice(normalizedBase.length);
        }
        var target = relPath + loc.search + loc.hash;
        if (!target || target === '/') {
          window.location.replace(normalizedBase);
          return;
        }
        var redirectUrl =
          normalizedBase +
          '?__spa_redirect=' +
          encodeURIComponent(target) +
          '&_sync=' +
          Date.now();
        window.location.replace(redirectUrl);
      })();
    </script>
  </head>
  <body></body>
</html>
`;

      this.emitFile({
        type: 'asset',
        fileName: '404.html',
        source: spaFallbackHtml,
      });
    },
  };
}

export default defineConfig(() => {
  const buildId = process.env.GELV_BUILD_ID || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  return {
    base: '/',
    define: {
      __APP_BUILD_ID__: JSON.stringify(buildId),
    },
    plugins: [react(), tailwindcss(), gelvLiveSyncPlugin(buildId)],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
