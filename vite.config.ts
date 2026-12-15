import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const mock = "http://127.0.0.1:8787";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: "127.0.0.1",
    proxy: {
      "/auth": { target: mock, changeOrigin: false },
      "/api": { target: mock, ws: true, changeOrigin: false },
      "/mock": { target: mock, changeOrigin: false },
    },
  },
  test: {
    environment: "node",
    testTimeout: 20000,
    hookTimeout: 20000,
    fileParallelism: false,
  },
});
