/*
 * Current Students is shared by the demo and the Platform (owner, 23/11). The screen calls this
 * interface, never an adapter: the demo provides its mock (demoStudentsApi.tsx), the Platform its API
 * client — the Platform bundle stays free of mocks.
 */
import { createContext, useContext, type ComponentType } from "react";
import type { StudentCard } from "@ogc/contracts";

export interface StudentsApi {
  key: readonly unknown[];
  /** "synthetic demo" or "staging": shown in the page subtitle. */
  note: string;
  Banner: ComponentType | null;
  list(): Promise<StudentCard[] | null>;
  /** S-1: where a card's actions go (the Platform only): write a letter, open a class */
  links?: {
    letter: (learnerId: string) => string;
    cls: (classId: string) => string;
    /** SP-1: the learner's profile (K-12 schools) */
    profile?: (learnerId: string) => string;
  };
  /** S-1: shown in place of review queues for teachers ("n waiting → Teaching") */
  Extra?: ComponentType | null;
  /** AV-1: a learner's avatar (character or initials), by learner id — the Platform only */
  Avatar?: ComponentType<{ id: string; name: string }>;
}

export const StudentsApiContext = createContext<StudentsApi | null>(null);
export function useStudentsApi(): StudentsApi {
  const api = useContext(StudentsApiContext);
  if (!api) throw new Error("StudentsApiContext is not provided");
  return api;
}
