import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts"],
    hookTimeout: 10_000,
    teardownTimeout: 10_000,
  },
});
