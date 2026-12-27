import { Inbox } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { RequestsView } from "@/components/requests-view";
import { TeamProvider } from "@/components/team-context";
import { getI18n } from "@/i18n/server";
import { appTimeZone, listPeople } from "@/lib/data";
import { getDb } from "@/lib/db";
import { panelVersion } from "@/lib/live";
import { listRequests } from "@/lib/requests";
import { requireSession } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("meta.requests") };
}

async function RequestsData() {
  await connection();
  const user = await requireSession();
  await panelVersion();
  const db = await getDb();
  const [{ pending, decided }, people] = await Promise.all([listRequests(db, user), listPeople(db)]);
  return (
    <TeamProvider key={user.id} user={user} people={people}>
      <RequestsView pending={pending} decided={decided} timeZone={appTimeZone()} />
    </TeamProvider>
  );
}

export default async function RequestsPage() {
  const { t } = await getI18n();
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6">
      <div>
        <h1 className="flex items-center gap-2 text-lg font-semibold">
          <Inbox className="size-5 text-accent" /> {t("requests.title")}
        </h1>
        <p className="text-sm text-muted">{t("requests.subtitle")}</p>
      </div>
      <Suspense fallback={<div className="h-40 animate-pulse rounded-lg border border-border" />}>
        <RequestsData />
      </Suspense>
    </div>
  );
}
