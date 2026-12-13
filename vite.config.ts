import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// GitHub Pages serves the site from /<repo>/; a custom domain later sets BASE=/
export default defineConfig({
  base: process.env.BASE ?? "/namitaly-album/",
  plugins: [react()],
});
