import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import legacy from "@vitejs/plugin-legacy";

// GitHub Pages serves the site from /<repo>/; a custom domain later sets BASE=/
export default defineConfig({
  base: process.env.BASE ?? "/namitaly-album/",
  plugins: [
    react(),
    // customers open links on old phones and inside Zalo/Facebook; give those browsers a compatible build
    legacy({ targets: ["defaults", "safari >= 12", "ios >= 12", "chrome >= 64", "android >= 7"], modernPolyfills: true }),
  ],
});
