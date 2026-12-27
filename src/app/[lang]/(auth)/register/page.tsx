import type { Metadata } from "next";
import { localizedRedirect } from "@/i18n/redirect";
import { connection } from "next/server";
import { Suspense } from "react";
import { getI18n } from "@/i18n/server";
import { getCurrentUser, hasUsers } from "@/lib/session";
import { logSetupCode } from "@/lib/setup";
import { AuthCard, FormSkeleton } from "../auth-card";
import { SetupForm, SignUpForm } from "../auth-forms";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("meta.register") };
}

/**
 * The first account is the admin's and needs the setup code; after that anyone
 * can sign up as an employee. The actions enforce the same rule, so posting to
 * them directly doesn't help.
 */
async function RegisterGate() {
  await connection();
  if (await getCurrentUser()) return localizedRedirect("/");
  const { t } = await getI18n();
  if (await hasUsers()) {
    return (
      <AuthCard title={t("auth.signUpTitle")} subtitle={t("auth.signUpSubtitle")}>
        <SignUpForm />
      </AuthCard>
    );
  }
  // Print the code again so it's in recent logs even if startup logs rotated away.
  await logSetupCode();
  return (
    <AuthCard title={t("auth.registerTitle")} subtitle={t("auth.registerSubtitle")}>
      <SetupForm />
    </AuthCard>
  );
}

export default async function RegisterPage() {
  const { t } = await getI18n();
  return (
    <Suspense
      fallback={
        <AuthCard title={t("auth.signUpTitle")} subtitle={t("auth.signUpSubtitle")}>
          <FormSkeleton fields={4} />
        </AuthCard>
      }
    >
      <RegisterGate />
    </Suspense>
  );
}
