"use client";

import Link from "next/link";
import { useActionState } from "react";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translate";
import { MAX_USERNAME_LENGTH, MIN_PASSWORD_LENGTH, MIN_USERNAME_LENGTH } from "@/lib/auth-constants";
import { login, register, signUp, type AuthFormState } from "./actions";

const initialState: AuthFormState = { error: null };

/**
 * The form's state and action. The Server Action is called from a function of the
 * page instead of being the form's action itself: a form that has one is posted by
 * the browser when the button is pressed before the scripts have arrived (slow
 * connection), and Next.js answers that post without the page around the form, a
 * blank screen. Like this React keeps the press and sends it as soon as it can.
 */
function useAuthForm(action: (state: AuthFormState, form: FormData) => Promise<AuthFormState>) {
  return useActionState((state: AuthFormState, form: FormData) => action(state, form), initialState);
}

type InputProps = { hint?: string } & React.InputHTMLAttributes<HTMLInputElement>;

function Field({ label, hint, ...input }: { label: string } & InputProps) {
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium">
      {label}
      <input className="input" required {...input} />
      {hint && <span className="text-xs font-normal text-muted">{hint}</span>}
    </label>
  );
}

function UsernameField({ value, ...input }: { value?: string } & InputProps) {
  const { t } = useI18n();
  return (
    <Field
      label={t("auth.username")}
      name="username"
      autoComplete="username"
      autoCapitalize="none"
      spellCheck={false}
      defaultValue={value}
      key={`u${value}`}
      {...input}
    />
  );
}

function FormError({ state }: { state: AuthFormState }) {
  const { t } = useI18n();
  if (!state.error) return null;
  // Every number an error may mention; each message uses its own.
  const vars = {
    min: MIN_PASSWORD_LENGTH,
    minUsername: MIN_USERNAME_LENGTH,
    maxUsername: MAX_USERNAME_LENGTH,
    count: state.retryMinutes ?? 0,
  };
  return (
    <p role="alert" className="text-sm text-red-600 dark:text-red-400">
      {t(state.error, vars)}
    </p>
  );
}

function OtherPage({ question, href, label }: { question: MessageKey; href: `/${string}`; label: MessageKey }) {
  const { t, locale } = useI18n();
  return (
    <p className="pt-1 text-center text-sm text-muted">
      {t(question)}{" "}
      <Link href={`/${locale}${href}`} className="font-medium text-accent underline-offset-2 hover:underline">
        {t(label)}
      </Link>
    </p>
  );
}

export function LoginForm() {
  const { t } = useI18n();
  const [state, action, pending] = useAuthForm(login);

  return (
    <form action={action} className="flex flex-col gap-3">
      <UsernameField value={state.username} autoFocus />
      <Field label={t("auth.password")} type="password" name="password" autoComplete="current-password" />
      <FormError state={state} />
      <button type="submit" disabled={pending} className="btn btn-primary justify-center">
        {pending ? t("auth.loggingIn") : t("auth.login")}
      </button>
      <OtherPage question="auth.noAccount" href="/register" label="auth.signUp" />
    </form>
  );
}

/** What both kinds of new account need: a name, a username and a password typed twice. */
function AccountFields({ state, focusName }: { state: AuthFormState; focusName?: boolean }) {
  const { t } = useI18n();
  return (
    <>
      <Field
        label={t("auth.name")}
        name="name"
        autoComplete="name"
        maxLength={80}
        autoFocus={focusName}
        defaultValue={state.name}
        key={`n${state.name}`}
      />
      <UsernameField value={state.username} hint={t("auth.usernameHint", { min: MIN_USERNAME_LENGTH })} maxLength={MAX_USERNAME_LENGTH} />
      <Field
        label={t("auth.password")}
        type="password"
        name="password"
        autoComplete="new-password"
        minLength={MIN_PASSWORD_LENGTH}
        placeholder={t("auth.passwordPlaceholder", { min: MIN_PASSWORD_LENGTH })}
      />
      <Field
        label={t("auth.passwordAgain")}
        type="password"
        name="confirm"
        autoComplete="new-password"
        minLength={MIN_PASSWORD_LENGTH}
      />
    </>
  );
}

/** First visit after installing: creates the admin account with the setup code. */
export function SetupForm() {
  const { t } = useI18n();
  const [state, action, pending] = useAuthForm(register);

  return (
    <form action={action} className="flex flex-col gap-3">
      <Field
        label={t("auth.setupCode")}
        hint={t("auth.setupCodeHint")}
        name="setupCode"
        autoComplete="off"
        spellCheck={false}
        autoFocus
        placeholder="XXXX-XXXX-XXXX-XXXX"
        className="input font-mono tracking-wider uppercase"
        defaultValue={state.setupCode}
        key={`c${state.setupCode}`}
      />
      <AccountFields state={state} />
      <FormError state={state} />
      <button type="submit" disabled={pending} className="btn btn-primary justify-center">
        {pending ? t("auth.creatingAccount") : t("auth.createAdmin")}
      </button>
    </form>
  );
}

/** Everyone after the admin: opens an employee account. */
export function SignUpForm() {
  const { t } = useI18n();
  const [state, action, pending] = useAuthForm(signUp);

  return (
    <form action={action} className="flex flex-col gap-3">
      <AccountFields state={state} focusName />
      <FormError state={state} />
      <button type="submit" disabled={pending} className="btn btn-primary justify-center">
        {pending ? t("auth.creatingAccount") : t("auth.signUp")}
      </button>
      <OtherPage question="auth.haveAccount" href="/login" label="auth.login" />
    </form>
  );
}
