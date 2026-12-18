import { describe, expect, it } from "vitest";
import NotFound from "@/app/not-found";

describe("vitest smoke", () => {
  it("runs", () => {
    expect(1 + 1).toBe(2);
  });

  it("resolves the @/ alias", () => {
    expect(typeof NotFound).toBe("function");
  });
});
