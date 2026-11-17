// Vite config for SIGNAL (TanStack Start + Nitro).
// Nitro picks its target automatically: Vercel's output format when building on Vercel,
// a Node server elsewhere (override with NITRO_PRESET).
// Never set ssr.external or resolve.external, and never add response compression:
// Vercel already compresses at the edge.
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";
import tsConfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  plugins: [
    tsConfigPaths(),
    tailwindcss(),
    // src/server.ts wraps TanStack Start's server entry with the SSR error page.
    tanstackStart({ server: { entry: "server" } }),
    nitro(),
    viteReact(),
  ],
  resolve: { dedupe: ["react", "react-dom", "@tanstack/react-router", "@tanstack/react-start"] },
});
