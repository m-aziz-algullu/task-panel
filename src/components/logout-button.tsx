"use client";

import { LogOut } from "lucide-react";
import { useTransition } from "react";
import { logout } from "@/app/[lang]/(auth)/actions";
import { useI18n } from "@/i18n/client";
import { deleteSubscription, existingSubscription, pushSupport } from "@/lib/push/browser";

/** Signing out never waits longer than this for the browser to forget its subscription. */
const PUSH_OFF_MS = 3_000;

/** Ends notifications on this browser, so whoever uses it next doesn't get this account's. */
async function stopNotifications() {
  if (pushSupport() !== "ok") return;
  const subscription = await existingSubscription();
  if (!subscription) return;
  await deleteSubscription({ endpoint: subscription.endpoint });
  await subscription.unsubscribe();
}

export function LogoutButton() {
  const { t } = useI18n();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      className="icon-btn"
      title={t("nav.logout")}
      aria-label={t("nav.logout")}
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const timeout = new Promise((resolve) => setTimeout(resolve, PUSH_OFF_MS));
          await Promise.race([stopNotifications(), timeout]).catch((error) =>
            console.warn("[push] Could not end the subscription:", error),
          );
          await logout();
        })
      }
    >
      <LogOut className="size-4" />
    </button>
  );
}
