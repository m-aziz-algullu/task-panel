import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/client";
import tr from "@/i18n/dictionaries/tr";

// In the app these are references to Server Actions. React can render such a function
// as an ordinary form post, which the browser sends by itself when it has no scripts yet.
vi.mock("../src/app/[lang]/(auth)/actions", () => {
  const reference = () => {
    const action = async () => ({ error: null });
    return Object.assign(action, {
      $$FORM_ACTION: () => ({ name: "$ACTION_ID_test", method: "POST", encType: "multipart/form-data", data: null }),
      bind: () => action,
    });
  };
  return { login: reference(), register: reference(), signUp: reference() };
});

const { LoginForm, SetupForm, SignUpForm } = await import("../src/app/[lang]/(auth)/auth-forms");

function renderForm(Form: ComponentType) {
  const page = { locale: "tr" as const, dict: tr, children: createElement(Form) };
  return renderToStaticMarkup(createElement(I18nProvider, page));
}

describe("sign-in forms before the page's scripts have arrived", () => {
  it.each([
    ["login", LoginForm],
    ["setup", SetupForm],
    ["sign-up", SignUpForm],
  ])("%s: the press waits for React instead of being posted by the browser", (_name, Form) => {
    const html = renderForm(Form);
    expect(html).toContain('type="password"');
    expect(html).not.toContain("$ACTION_ID_test");
    expect(html).toContain("React form unexpectedly submitted");
  });
});
