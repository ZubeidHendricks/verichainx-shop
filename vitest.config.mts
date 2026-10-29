import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const devnet = process.env.VITEST_DEVNET === "1";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: devnet ? ["tests/devnet/**/*.test.ts"] : ["tests/*.test.ts"],
    setupFiles: ["tests/setup.ts"],
    environment: "node",
    testTimeout: devnet ? 240_000 : 10_000,
    hookTimeout: devnet ? 600_000 : 10_000,
    fileParallelism: !devnet,
    sequence: { concurrent: false },
  },
});
