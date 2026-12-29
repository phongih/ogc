// Staff and class teachers: Current Students — one of three care levels with the evidence behind
// it (owner 22/11 + 23/11), on the API. Learning evidence is the placement seed and class-course
// quiz scores and approved speaking rehearsals; attendance and make-ups come from the schedule.
// S-1 (owner 22/12): cards link to a letter and to the class; teachers review on Teaching, so here
// they get a one-line pointer; staff keep the (read-only) review queues.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { StudentsView } from "../../features/students/StudentsView";
import { StudentsApiContext, type StudentsApi } from "../../features/students/studentsApi";
import { platformApi } from "../client";
import { useSignedIn } from "../App";
import { PolicyBanner } from "../workforce";
import { MissionReviewCard } from "../missions";
import { SpeakingReviewCard } from "../speaking";
import { useT } from "../../i18n";
import { Avatar } from "../avatars";
import { usePackages } from "../packages";

function ReviewPointer() {
  const t = useT();
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["teaching-overview"],
    queryFn: () => platformApi.teachingOverview(s),
  });
  const n = q.data
    ? q.data.reviews.speaking + q.data.reviews.missions + q.data.reviews.selfStudy
    : 0;
  if (!n) return null;
  return (
    <Link
      to="/teaching"
      className="flex items-center gap-2 rounded-ogc-lg border border-border bg-surface px-4 py-3 text-sm shadow-sm hover:bg-surface-2"
    >
      <span className="rounded-full bg-danger-weak px-2 py-0.5 text-xs font-semibold text-danger">
        {n}
      </span>
      <span className="flex-1">{t("Waiting for review")}</span>
      <span className="text-brand">{t("Teaching")} →</span>
    </Link>
  );
}

export function LearnerAvatar({ id, name }: { id: string; name: string }) {
  const s = useSignedIn();
  const plain = (
    <Avatar session={s} id={id} name={name} size={44} fallbackClassName="ogc-tone-solid" />
  );
  // K12-MB-3c: staff see the school's photo (from ManageBac, when the school recorded the basis)
  return s.role === "staff" ? <StudentPhoto id={id} name={name} fallback={plain} /> : plain;
}

/** A student's photo, asked for once the card is on screen; the avatar when there is none. */
function StudentPhoto({ id, name, fallback }: { id: string; name: string; fallback: ReactNode }) {
  const s = useSignedIn();
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    if (typeof IntersectionObserver === "undefined") return setSeen(true);
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setSeen(true));
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  const q = useQuery({
    queryKey: ["student-photo", s.orgId, id],
    queryFn: async () => {
      const b = await platformApi.studentPhoto(s, id).catch(() => null);
      return b ? URL.createObjectURL(b) : null;
    },
    enabled: seen,
    staleTime: 3_600_000,
    gcTime: 3_600_000,
  });
  return (
    <span ref={ref} className="inline-flex shrink-0">
      {q.data ? (
        <img
          src={q.data}
          alt={name}
          width={44}
          height={44}
          className="h-11 w-11 rounded-full object-cover"
        />
      ) : (
        fallback
      )}
    </span>
  );
}

export function PlatformStudentsPage() {
  const s = useSignedIn();
  const teacher = s.role === "teacher";
  const k12 = usePackages(s).includes("k12");
  const api = useMemo<StudentsApi>(
    () => ({
      key: ["students", s.principalId],
      note: "",
      Banner: PolicyBanner,
      list: () => platformApi.students(s),
      links: {
        letter: (id) => `/letters?learner=${encodeURIComponent(id)}`,
        cls: (id) => `/classes/${encodeURIComponent(id)}`,
        ...(k12 ? { profile: (id: string) => `/students/${encodeURIComponent(id)}` } : {}),
      },
      Extra: teacher ? ReviewPointer : null,
      Avatar: LearnerAvatar,
    }),
    [s, teacher, k12],
  );
  return (
    <StudentsApiContext.Provider value={api}>
      <StudentsView back={null} />
      {teacher ? null : (
        <div className="mt-4">
          <SpeakingReviewCard />
          <MissionReviewCard />
        </div>
      )}
    </StudentsApiContext.Provider>
  );
}
