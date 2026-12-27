import { Users } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { TeamView } from "@/components/team-view";
import { getI18n } from "@/i18n/server";
import { appTimeZone } from "@/lib/data";
import { getDb } from "@/lib/db";
import { panelVersion } from "@/lib/live";
import { requireAdmin } from "@/lib/session";
import { listTeam } from "@/lib/team";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("meta.team") };
}

async function TeamData() {
  await connection();
  const user = await requireAdmin();
  await panelVersion();
  return <TeamView members={await listTeam(await getDb())} viewerId={user.id} timeZone={appTimeZone()} />;
}

export default async function TeamPage() {
  const { t } = await getI18n();
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6">
      <div>
        <h1 className="flex items-center gap-2 text-lg font-semibold">
          <Users className="size-5 text-accent" /> {t("team.title")}
        </h1>
        <p className="text-sm text-muted">{t("team.subtitle")}</p>
      </div>
      <Suspense fallback={<div className="h-40 animate-pulse rounded-lg border border-border" />}>
        <TeamData />
      </Suspense>
    </div>
  );
}
