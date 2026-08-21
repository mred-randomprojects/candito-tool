import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import path from "path";

const BASE = "/candito-tool/";

export default defineConfig({
  plugins: [
    react(),
    // Precaches the app shell so the tracker opens in a gym with no signal.
    // "prompt" keeps a new build waiting behind a tap instead of reloading the
    // page from under someone mid-workout.
    VitePWA({
      registerType: "prompt",
      includeAssets: ["apple-touch-icon.png", "icon.svg"],
      manifest: {
        name: "Candito Tracker",
        short_name: "Candito",
        description: "Jonnie Candito training programs, tracked set by set.",
        start_url: BASE,
        scope: BASE,
        display: "standalone",
        orientation: "portrait",
        background_color: "#0a0a12",
        theme_color: "#0a0a12",
        icons: [
          { src: `${BASE}icon-192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
          { src: `${BASE}icon-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
          { src: `${BASE}icon-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,ico,woff2}"],
        navigateFallback: `${BASE}index.html`,
        cleanupOutdatedCaches: true,
        // Take control on the first install so the very next load is served
        // from cache. Updates still wait for the prompt (skipWaiting is off).
        clientsClaim: true,
      },
    }),
  ],
  base: BASE,
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Split the big stable dependencies into their own chunks so app
        // updates don't force phones to re-download the whole vendor code.
        manualChunks: {
          react: ["react", "react-dom", "react-router-dom"],
          firebase: ["firebase/app", "firebase/auth", "firebase/firestore"],
        },
      },
    },
  },
});
