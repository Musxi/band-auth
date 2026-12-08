import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { devBffPlugin } from "./src/dev-bff-plugin";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  return {
    plugins: [react(), devBffPlugin(env)],
  };
});
