import type { Metadata } from "next";
import { Suspense } from "react";
import { CompletedView } from "@/components/completed-view";
import { CompletedSkeleton } from "@/components/skeletons";
import { TeamProvider } from "@/components/team-context";
import { getI18n } from "@/i18n/server";
import { getCompletedData } from "@/lib/data";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("meta.completed") };
}

async function CompletedData() {
  const { user, people, tasks, tags, clock, agent } = await getCompletedData();
  return (
    <TeamProvider key={user.id} user={user} people={people}>
      <CompletedView tasks={tasks} tags={tags} clock={clock} agent={agent} />
    </TeamProvider>
  );
}

export default async function CompletedPage() {
  const { t } = await getI18n();
  return (
    <Suspense fallback={<CompletedSkeleton title={t("completed.title")} />}>
      <CompletedData />
    </Suspense>
  );
}
