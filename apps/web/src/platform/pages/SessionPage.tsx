// Mark attendance for one session (real API). Every learner needs a mark; a later save replaces
// the earlier one.
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import type { AttendanceMark, RecordAttendanceResult } from "@ogc/contracts";
import { Button, Card, ErrorState, PageHeader, Spinner } from "../../ui";
import { formatCenterDateTime } from "../../lib/centerTime";
import { platformApi } from "../client";
import { useSignedIn } from "../App";
import { useI18n } from "../../i18n";

const MARKS: AttendanceMark[] = ["present", "late", "absent"];
const MARK_LABEL: Record<AttendanceMark, string> = {
  present: "Present",
  late: "Late",
  absent: "Absent",
};
const MARK_TONE: Record<AttendanceMark, string> = {
  present: "bg-success text-white font-semibold",
  late: "bg-amber text-white font-semibold",
  absent: "bg-danger text-white font-semibold",
};
const REFUSAL: Record<string, string> = {
  not_found: "Not found.",
  not_started: "This session has not started yet.",
  incomplete: "Every learner needs a mark.",
  not_on_roster: "A learner is not on this class.",
  cancelled: "This session was cancelled.",
};

export function SessionPage() {
  const { t, locale } = useI18n();
  const session = useSignedIn();
  const id = useParams().id ?? "";
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["session-attendance", id],
    queryFn: () => platformApi.sessionAttendance(session, id),
  });
  const [marks, setMarks] = useState<Record<string, AttendanceMark>>({});
  useEffect(() => {
    if (!q.data) return;
    const m: Record<string, AttendanceMark> = {};
    for (const r of q.data.rows) if (r.mark) m[r.learnerId] = r.mark;
    setMarks(m);
  }, [q.data]);
  const save = useMutation({
    mutationFn: () =>
      platformApi.recordAttendance(
        session,
        id,
        Object.entries(marks).map(([learnerId, mark]) => ({ learnerId, mark })),
      ),
    onSuccess: (r: RecordAttendanceResult) => {
      if (r.ok) {
        qc.setQueryData(["session-attendance", id], r.attendance);
        void qc.invalidateQueries({ queryKey: ["to-mark"] });
      }
    },
  });
  if (q.isLoading) return <Spinner label="Loading session" />;
  if (q.isError || !q.data) return <ErrorState message="This session is not available to you." />;
  const a = q.data;
  const complete = a.rows.every((r) => marks[r.learnerId]);
  return (
    <section>
      <PageHeader
        title={a.className}
        subtitle={`${a.session.title} · ${formatCenterDateTime(a.session.at, locale)}`}
      />
      <Card>
        <ul className="divide-y divide-border">
          {a.rows.map((r) => (
            <li
              key={r.learnerId}
              className="flex flex-wrap items-center justify-between gap-2 py-3"
            >
              <span className="text-sm">
                <span className="font-medium">{r.displayName}</span>
                {r.makeupFor ? (
                  <span className="text-muted">
                    {" "}
                    · {t("make-up for {what}", { what: r.makeupFor })}
                  </span>
                ) : null}
              </span>
              <span
                role="radiogroup"
                aria-label={r.displayName}
                className="inline-flex rounded-full border border-border p-0.5"
              >
                {MARKS.map((m) => (
                  <label
                    key={m}
                    className={`cursor-pointer rounded-full px-3 py-1.5 text-sm transition ${
                      marks[r.learnerId] === m ? MARK_TONE[m] : "text-muted hover:text-fg"
                    }`}
                  >
                    <input
                      type="radio"
                      className="sr-only"
                      name={`mark-${r.learnerId}`}
                      aria-label={`${r.displayName} ${m}`}
                      checked={marks[r.learnerId] === m}
                      onChange={() => setMarks((x) => ({ ...x, [r.learnerId]: m }))}
                    />
                    {t(MARK_LABEL[m])}
                  </label>
                ))}
              </span>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button disabled={!complete || save.isPending} onClick={() => save.mutate()}>
            {t("Save attendance")}
          </Button>
          {save.data?.ok ? (
            <span role="status" className="text-sm text-muted">
              {t("Saved.")}
            </span>
          ) : null}
          {save.data && !save.data.ok ? (
            <span role="alert" className="text-sm text-danger">
              {t(REFUSAL[save.data.reason] ?? save.data.reason)}
            </span>
          ) : null}
        </div>
      </Card>
    </section>
  );
}
