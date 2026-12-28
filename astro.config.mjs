import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";
import cspHashes from "./scripts/csp-hashes-plugin.mjs";

export default defineConfig({
  site: "https://zabirboutiques.com",
  output: "server",
  session: false,
  integrations: [react()],
  adapter: cloudflare({
    runtime: { mode: "advanced" },
    imageService: { build: "compile", runtime: "passthrough" },
    // Builds run offline (no CF API token); remote binding proxying is only
    // needed in authenticated dev sessions. Deployed Workers get real
    // bindings from cloudflare.config.ts regardless of this flag.
    remoteBindings: false,
  }),
  prefetch: {
    prefetchAll: false,
    defaultStrategy: "hover",
  },
  vite: {
    plugins: [tailwindcss(), cspHashes()],
    build: { minify: true },
  },
});
