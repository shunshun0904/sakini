import { AuthApiError, AuthRetryableFetchError } from "@supabase/supabase-js";
import { PATHS } from "@sakini/shared";
import { describe, expect, it, vi } from "vitest";
import {
  confirmEmailLink,
  invalidEmailLinkPath,
  isRegistrationLink,
  parseEmailLink,
} from "./email-link";

const login = { type: "email" as const, tokenHash: "t", next: "/onboarding", registration: false };
const change = { ...login, type: "email_change" as const };
const register = { ...change, registration: true };

function ok(user: Record<string, unknown> | null, session: Record<string, unknown> | null = {}) {
  return vi.fn(async () => ({ data: { user, session }, error: null }) as never);
}

function failed(error: unknown) {
  return vi.fn(async () => ({ data: { user: null, session: null }, error }) as never);
}

describe("メールのリンクの問い合わせを読む（設計判断 183）", () => {
  it("トークンと種類があれば読み、移る先はサイトの中のパスにする", () => {
    expect(parseEmailLink({ token_hash: "t", type: "email", next: "/home" })).toEqual({
      type: "email",
      tokenHash: "t",
      next: "/home",
      registration: false,
    });
    expect(
      parseEmailLink({ token_hash: "t", type: "email", next: "https://evil.example" }),
    ).toEqual({ type: "email", tokenHash: "t", next: "/onboarding", registration: false });
  });

  it("メールアドレスの登録のリンクは、email_change に purpose=register が付いたものだけ（設計判断 211）", () => {
    expect(
      parseEmailLink({ token_hash: "t", type: "email_change", purpose: "register" }),
    ).toMatchObject({ type: "email_change", registration: true });
    expect(parseEmailLink({ token_hash: "t", type: "email_change" })).toMatchObject({
      registration: false,
    });
    expect(parseEmailLink({ token_hash: "t", type: "email", purpose: "register" })).toMatchObject({
      registration: false,
    });
    expect(isRegistrationLink("email_change", { purpose: ["register", "x"] })).toBe(false);
  });

  it("形が違えば読まない（確かめずに無効として扱う）", () => {
    expect(parseEmailLink({ type: "email" })).toBeNull();
    expect(parseEmailLink({ token_hash: "t" })).toBeNull();
    expect(parseEmailLink({ token_hash: "t", type: "sms" })).toBeNull();
    expect(parseEmailLink({ token_hash: ["a", "b"], type: "email" })).toBeNull();
  });

  it("無効なリンクは、ログインの画面か、メールアドレスの変更の結果へ移す", () => {
    expect(invalidEmailLinkPath("email")).toBe("/login?error=link_invalid");
    expect(invalidEmailLinkPath(null)).toBe("/login?error=link_invalid");
    expect(invalidEmailLinkPath("email_change")).toBe(`${PATHS.emailChanged}?status=invalid`);
    expect(invalidEmailLinkPath("email_change", true)).toBe(
      `${PATHS.emailChanged}?status=invalid&purpose=register`,
    );
    expect(invalidEmailLinkPath("email", true)).toBe("/login?error=link_invalid");
  });
});

describe("ボタンを押したときの確かめ（設計判断 183）", () => {
  it("ログインは、確かめられたら前回のログインの方法を覚えて、next へ移す（設計判断 216）", async () => {
    const verify = ok({ id: "u1" });
    const syncBillingEmail = vi.fn(async () => undefined);
    const rememberLogin = vi.fn();
    await expect(
      confirmEmailLink(login, { verify, syncBillingEmail, rememberLogin }),
    ).resolves.toEqual({
      status: "redirect",
      path: "/onboarding",
    });
    expect(verify).toHaveBeenCalledWith({ type: "email", token_hash: "t" });
    expect(syncBillingEmail).not.toHaveBeenCalled();
    expect(rememberLogin).toHaveBeenCalledTimes(1);
  });

  it("ログインできなかったとき・メールアドレスの変更と登録では、前回のログインの方法を覚えない", async () => {
    const syncBillingEmail = vi.fn(async () => undefined);
    const rememberLogin = vi.fn();
    const expired = new AuthApiError("Token has expired or is invalid", 403, "otp_expired");
    await confirmEmailLink(login, { verify: failed(expired), syncBillingEmail, rememberLogin });
    const done = { id: "u1", email: "new@example.com", new_email: null };
    await confirmEmailLink(change, { verify: ok(done), syncBillingEmail, rememberLogin });
    await confirmEmailLink(register, { verify: ok(done), syncBillingEmail, rememberLogin });
    expect(rememberLogin).not.toHaveBeenCalled();
  });

  it("無効・期限切れは無効のページへ。止められた（429）・通信の失敗は、同じ画面で押し直せる", async () => {
    const syncBillingEmail = vi.fn(async () => undefined);
    const expired = new AuthApiError("Token has expired or is invalid", 403, "otp_expired");
    await expect(
      confirmEmailLink(login, { verify: failed(expired), syncBillingEmail }),
    ).resolves.toEqual({ status: "redirect", path: "/login?error=link_invalid" });
    await expect(
      confirmEmailLink(change, { verify: failed(expired), syncBillingEmail }),
    ).resolves.toEqual({ status: "redirect", path: `${PATHS.emailChanged}?status=invalid` });
    await expect(
      confirmEmailLink(register, { verify: failed(expired), syncBillingEmail }),
    ).resolves.toEqual({
      status: "redirect",
      path: `${PATHS.emailChanged}?status=invalid&purpose=register`,
    });

    const limited = new AuthApiError("Too many requests", 429, "over_request_rate_limit");
    await expect(
      confirmEmailLink(login, { verify: failed(limited), syncBillingEmail }),
    ).resolves.toEqual({ status: "rate_limited" });

    const offline = new AuthRetryableFetchError("Failed to fetch", 0);
    await expect(
      confirmEmailLink(login, { verify: failed(offline), syncBillingEmail }),
    ).resolves.toEqual({ status: "failed" });
    const down = new AuthApiError("Internal error", 500, "unexpected_failure");
    await expect(
      confirmEmailLink(login, { verify: failed(down), syncBillingEmail }),
    ).resolves.toEqual({ status: "failed" });
    const thrown = vi.fn(async () => {
      throw new Error("network");
    });
    await expect(confirmEmailLink(login, { verify: thrown, syncBillingEmail })).resolves.toEqual({
      status: "failed",
    });
  });

  it("メールアドレスの変更が済んだら、決済のメールアドレスもそろえてから結果へ移す（そろえられなくても進む）", async () => {
    const done = { id: "u1", email: "new@example.com", new_email: null };
    const syncBillingEmail = vi.fn(async () => undefined);
    await expect(confirmEmailLink(change, { verify: ok(done), syncBillingEmail })).resolves.toEqual(
      { status: "redirect", path: PATHS.emailChanged },
    );
    expect(syncBillingEmail).toHaveBeenCalledTimes(1);

    const broken = vi.fn(async () => {
      throw new Error("rate limited");
    });
    await expect(
      confirmEmailLink(change, { verify: ok(done), syncBillingEmail: broken }),
    ).resolves.toEqual({ status: "redirect", path: PATHS.emailChanged });
  });

  it("前のメールアドレスでの確かめを待っている間は、そろえずに「受け付けました」へ移す", async () => {
    const syncBillingEmail = vi.fn(async () => undefined);
    const pending = { id: "u1", email: "old@example.com", new_email: "new@example.com" };
    await expect(
      confirmEmailLink(change, { verify: ok(pending), syncBillingEmail }),
    ).resolves.toEqual({ status: "redirect", path: `${PATHS.emailChanged}?status=pending` });
    await expect(
      confirmEmailLink(change, {
        verify: ok({ id: "u1", email: "new@example.com" }, null),
        syncBillingEmail,
      }),
    ).resolves.toEqual({ status: "redirect", path: `${PATHS.emailChanged}?status=pending` });
    expect(syncBillingEmail).not.toHaveBeenCalled();
  });

  it("メールアドレスの登録（設計判断 211）は、1回の確かめで済み、登録が済んだ案内へ移す", async () => {
    const syncBillingEmail = vi.fn(async () => undefined);
    const done = { id: "u1", email: "new@example.com", new_email: null };
    await expect(
      confirmEmailLink(register, { verify: ok(done), syncBillingEmail }),
    ).resolves.toEqual({ status: "redirect", path: `${PATHS.emailChanged}?status=registered` });
    expect(syncBillingEmail).toHaveBeenCalledTimes(1);
  });
});
