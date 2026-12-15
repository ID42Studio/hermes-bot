import { describe, expect, it } from "vitest";
import { isUnencryptedRemote } from "./insecure";

describe("isUnencryptedRemote", () => {
  it("flags plain http to another machine", () => {
    expect(isUnencryptedRemote("http://hermes.example.com")).toBe(true);
    expect(isUnencryptedRemote("http://192.168.0.10:8642")).toBe(true);
    expect(isUnencryptedRemote("  http://gateway.lan/hermes/ ")).toBe(true);
    expect(isUnencryptedRemote("HTTP://Example.com")).toBe(true);
  });

  it("stays quiet for https", () => {
    expect(isUnencryptedRemote("https://hermes.example.com")).toBe(false);
    expect(isUnencryptedRemote("https://192.168.0.10:8642")).toBe(false);
  });

  it("stays quiet for loopback over http", () => {
    expect(isUnencryptedRemote("http://localhost:8642")).toBe(false);
    expect(isUnencryptedRemote("http://LOCALHOST")).toBe(false);
    expect(isUnencryptedRemote("http://gateway.localhost")).toBe(false);
    expect(isUnencryptedRemote("http://127.0.0.1:8642")).toBe(false);
    expect(isUnencryptedRemote("http://127.1.2.3")).toBe(false);
    expect(isUnencryptedRemote("http://[::1]:8642")).toBe(false);
  });

  it("does not treat look-alike hosts as loopback", () => {
    expect(isUnencryptedRemote("http://localhost.example.com")).toBe(true);
    expect(isUnencryptedRemote("http://127.0.0.1.example.com")).toBe(true);
  });

  it("stays quiet while the address is incomplete or invalid", () => {
    expect(isUnencryptedRemote("")).toBe(false);
    expect(isUnencryptedRemote("hermes.example.com")).toBe(false);
    expect(isUnencryptedRemote("ftp://hermes.example.com")).toBe(false);
  });
});
