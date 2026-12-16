import { describe, expect, it } from "vitest";
import { canonicalProfileName, profileNameProblem } from "./names";
import { redact } from "../debug";

describe("profile names", () => {
  it("canonicalizes and rejects reserved or messy ids", () => {
    expect(canonicalProfileName(" Auxiliar ")).toBe("auxiliar");
    expect(profileNameProblem("auxiliar")).toBeNull();
    expect(profileNameProblem("")).toBe("empty");
    expect(profileNameProblem("Bad Name")).toBe("invalid");
    expect(profileNameProblem("default")).toBe("reserved");
    expect(profileNameProblem("hermes")).toBe("reserved");
  });
});

describe("request log redaction", () => {
  it("strips secret assignments and keeps the method text readable", () => {
    expect(redact("password=hunter2 ticket: abc cookie=sid")).toBe(
      "password=[redacted] ticket=[redacted] cookie=[redacted]",
    );
    expect(redact('api_key=fixture-key {"api_key":"fixture-key"}')).toBe(
      'api_key=[redacted] {"api_key":"[redacted]"}',
    );
  });
});
