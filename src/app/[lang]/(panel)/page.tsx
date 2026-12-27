import { Suspense } from "react";
import { Board } from "@/components/board";
import { BoardSkeleton } from "@/components/skeletons";
import { TeamProvider } from "@/components/team-context";
import { getBoardData } from "@/lib/data";

async function BoardData() {
  const { user, people, tasks, tags, routines, clock, agent } = await getBoardData();
  return (
    // Keyed by account: Next keeps visited pages alive, and nothing one person had open
    // may show up for the next one who signs in here.
    <TeamProvider key={user.id} user={user} people={people}>
      <Board tasks={tasks} tags={tags} routines={routines} clock={clock} agent={agent} />
    </TeamProvider>
  );
}

export default function BoardPage() {
  return (
    <Suspense fallback={<BoardSkeleton />}>
      <BoardData />
    </Suspense>
  );
}
