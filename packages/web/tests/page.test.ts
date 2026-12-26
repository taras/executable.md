import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";

import { CONTENT_SECURITY_POLICY, SECURITY_HEADERS } from "../src/page.ts";

describe("security headers", () => {
  it("fixes every header to its exact value", function* () {
    expect(SECURITY_HEADERS).toEqual({
      "Content-Security-Policy": CONTENT_SECURITY_POLICY,
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    });
  });

  it("locks the content security policy to same-origin resources and no other origin", function* () {
    expect(CONTENT_SECURITY_POLICY).toBe(
      "default-src 'none'; script-src 'self'; style-src 'self'; " +
        "img-src 'self'; connect-src 'self'; base-uri 'none'; " +
        "form-action 'self'; frame-ancestors 'none'",
    );
  });

  it("admits no inline scripts, inline styles, data URLs, or external origins", function* () {
    const directives = new Map(
      CONTENT_SECURITY_POLICY.split("; ").map((directive) => {
        const [name, ...values] = directive.split(" ");
        return [name, values];
      }),
    );

    expect(directives.get("default-src")).toEqual(["'none'"]);
    expect(directives.get("script-src")).toEqual(["'self'"]);
    expect(directives.get("style-src")).toEqual(["'self'"]);
    expect(directives.has("style-src-attr")).toBe(false);
    expect(directives.has("font-src")).toBe(false);
    expect(CONTENT_SECURITY_POLICY.includes("unsafe-inline")).toBe(false);
    expect(CONTENT_SECURITY_POLICY.includes("unsafe-eval")).toBe(false);
    expect(/(https?|blob|data):/.test(CONTENT_SECURITY_POLICY)).toBe(false);
    expect(CONTENT_SECURITY_POLICY.includes("*")).toBe(false);
  });
});
