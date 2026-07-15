import { describe, expect, it } from "vitest";
import webViteConfig from "../../vite.config";

describe("web Vite runtime dependency boundary", () => {
  it("deduplicates React singletons across linked workspace packages", () => {
    expect(webViteConfig).not.toBeTypeOf("function");
    const config = webViteConfig as Exclude<typeof webViteConfig, Function>;

    expect(config.resolve?.dedupe).toEqual(
      expect.arrayContaining(["react", "react-dom"]),
    );
  });
});
