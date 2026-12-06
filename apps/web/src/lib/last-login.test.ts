import { LAST_LOGIN_COOKIE, settleLastLogin, switchBackLastLogin } from "@sakini/shared";
import { describe, expect, it } from "vitest";
import {
  forgetLastLogin,
  lastLoginCookieOptions,
  lastLoginCookieString,
  lastLoginFromCookieString,
  readLastLogin,
  rememberLogin,
  updateLastLogin,
} from "./last-login";

/** Route Handler の cookies() の代わり（読んだ値・書いた値・消した名前を残す） */
function cookieStore(initial?: string) {
  const values = new Map<string, string>(initial ? [[LAST_LOGIN_COOKIE, initial]] : []);
  const sets: { name: string; value: string; options: unknown }[] = [];
  const deletes: string[] = [];
  return {
    sets,
    deletes,
    get(name: string) {
      const value = values.get(name);
      return value === undefined ? undefined : { value };
    },
    set(name: string, value: string, options: unknown) {
      values.set(name, value);
      sets.push({ name, value, options });
    },
    delete(name: string) {
      values.delete(name);
      deletes.push(name);
    },
  };
}

describe("前回のログインの Cookie（設計判断 216）", () => {
  it("ブラウザでも書けるよう httpOnly にせず、1年覚える", () => {
    expect(lastLoginCookieOptions(true)).toEqual({
      httpOnly: false,
      sameSite: "lax",
      secure: true,
      path: "/",
      maxAge: 31_536_000,
    });
    expect(lastLoginCookieOptions(false).secure).toBe(false);
  });

  it("ログインできた方法を覚え、違う方法なら前の方法も残す", () => {
    const store = cookieStore();
    rememberLogin(store, "line", true);
    expect(readLastLogin(store)).toEqual({ last: "line", previous: null });
    rememberLogin(store, "google", true);
    expect(readLastLogin(store)).toEqual({ last: "google", previous: "line" });
    expect(store.sets.at(-1)).toEqual({
      name: LAST_LOGIN_COOKIE,
      value: "google.line",
      options: lastLoginCookieOptions(true),
    });
  });

  it("同じ方法でも書き直して、覚える長さを延ばす", () => {
    const store = cookieStore("line");
    rememberLogin(store, "line", false);
    expect(store.sets).toHaveLength(1);
    expect(store.sets[0]?.value).toBe("line");
  });

  it("変えるときは、変わったときだけ書き、なくなったら消す", () => {
    const settled = cookieStore("google.line");
    updateLastLogin(settled, settleLastLogin, true);
    expect(settled.sets.map((set) => set.value)).toEqual(["google"]);
    // もう一度落ち着かせても、変わらないので書かない
    updateLastLogin(settled, settleLastLogin, true);
    expect(settled.sets).toHaveLength(1);

    const switched = cookieStore("google.line");
    updateLastLogin(switched, switchBackLastLogin, true);
    expect(readLastLogin(switched)).toEqual({ last: "line", previous: null });

    const cleared = cookieStore("google");
    updateLastLogin(cleared, () => null, true);
    expect(cleared.deletes).toEqual([LAST_LOGIN_COOKIE]);
    // Cookie がなければ消さない
    const empty = cookieStore();
    updateLastLogin(empty, () => null, true);
    expect(empty.deletes).toEqual([]);
    updateLastLogin(empty, settleLastLogin, true);
    expect(empty.sets).toEqual([]);
  });

  it("退会したら忘れる（Cookie がなければ何もしない）", () => {
    const store = cookieStore("google.line");
    forgetLastLogin(store);
    expect(store.deletes).toEqual([LAST_LOGIN_COOKIE]);
    expect(readLastLogin(store)).toBeNull();
    const empty = cookieStore();
    forgetLastLogin(empty);
    expect(empty.deletes).toEqual([]);
  });

  it("ブラウザの document.cookie から読み、サーバーと同じ属性で書く", () => {
    expect(lastLoginFromCookieString("")).toBeNull();
    expect(lastLoginFromCookieString("a=1; sakini_last_login=google.line; b=2")).toEqual({
      last: "google",
      previous: "line",
    });
    expect(lastLoginFromCookieString("sakini_last_login_x=line")).toBeNull();
    expect(lastLoginFromCookieString("sakini_last_login=%E0%A4%A")).toBeNull();
    expect(lastLoginCookieString({ last: "email", previous: "line" }, true)).toBe(
      "sakini_last_login=email.line; Path=/; Max-Age=31536000; SameSite=Lax; Secure",
    );
    expect(lastLoginCookieString({ last: "email", previous: null }, false)).toBe(
      "sakini_last_login=email; Path=/; Max-Age=31536000; SameSite=Lax",
    );
  });
});
