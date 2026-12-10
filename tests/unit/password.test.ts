import { describe, expect, it } from "vitest";
import { hashPassword, verifyAgainstDummyHash, verifyPassword } from "@/lib/auth/password";

describe("password hashing", () => {
  it("produces an Argon2id hash with the configured cost and a random salt", async () => {
    const password = "correct-horse-battery-staple";
    const first = await hashPassword(password);
    const second = await hashPassword(password);

    expect(first).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(first).not.toContain(password);
    expect(first).not.toBe(second);
  });

  it("verifies the right password and rejects a wrong one", async () => {
    const hash = await hashPassword("correct-horse-battery-staple");
    await expect(verifyPassword(hash, "correct-horse-battery-staple")).resolves.toBe(true);
    await expect(verifyPassword(hash, "Correct-horse-battery-staple")).resolves.toBe(false);
  });

  it("treats a malformed hash as a failed verification", async () => {
    await expect(verifyPassword("not-a-hash", "anything")).resolves.toBe(false);
  });

  it("dummy verification never succeeds", async () => {
    await expect(verifyAgainstDummyHash("anything")).resolves.toBe(false);
  });
});
