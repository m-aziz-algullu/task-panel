"use client";

import { createContext, useContext, useMemo } from "react";
import type { CurrentUser } from "@/lib/session";
import type { Person } from "@/lib/types";

type Team = {
  /** Whoever is signed in. */
  user: CurrentUser;
  /** Everyone with an account, closed ones included. */
  people: Person[];
  personById: Map<number, Person>;
};

const TeamContext = createContext<Team | null>(null);

/** Who is looking and who else is here, for the cards, dialogs and comments below it. */
export function TeamProvider({ user, people, children }: { user: CurrentUser; people: Person[]; children: React.ReactNode }) {
  const value = useMemo(
    () => ({ user, people, personById: new Map(people.map((person) => [person.id, person])) }),
    [user, people],
  );
  return <TeamContext.Provider value={value}>{children}</TeamContext.Provider>;
}

export function useTeam(): Team {
  const value = useContext(TeamContext);
  if (!value) throw new Error("useTeam must be used inside <TeamProvider>.");
  return value;
}
