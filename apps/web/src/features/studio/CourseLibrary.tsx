/*
 * Course Studio — the courses of the org the viewer may see, and "New course" (courses:author).
 * A teacher sees their own courses plus published ones (read-only); staff see every course.
 */
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCourseStudioApi } from "./courseStudioApi";
import { formatCenterDate } from "../../lib/centerTime";
import { Button, Card } from "../../ui";
import { AUTHORED_STATUS, Refused } from "./CourseEditorView";
import { useI18n } from "../../i18n";

export function CourseLibrary({ base }: { base: string }) {
  const { t, locale } = useI18n();
  const api = useCourseStudioApi();
  const qc = useQueryClient();
  const nav = useNavigate();
  const q = useQuery({
    queryKey: [...api.key, "list"],
    queryFn: () => api.list(),
  });
  const [title, setTitle] = useState("");
  const [level, setLevel] = useState("");
  const create = useMutation({
    mutationFn: () => api.create(title, level),
    onSuccess: (r) => {
      void api.onChanged(qc);
      if (r.ok && r.ref) nav(`${base}/${r.ref}`);
    },
  });
  if (!q.data) return null;
  const review = q.data.courses.filter((c) => c.canReview);
  return (
    <Card>
      <section aria-label="Courses" className="space-y-2 text-sm">
        <h2 className="text-lg font-medium">{t("Courses")}</h2>
        {review.length ? (
          <p className="text-sm" data-testid="to-review">
            {t("Waiting for your review: {list}", { list: review.map((c) => c.title).join(", ") })}
          </p>
        ) : null}
        <div className="overflow-x-auto">
        <table className="w-full min-w-[560px]" aria-label="Course list">
          <thead>
            <tr className="text-left text-muted">
              {["Course", "Owner", "Status", "Lessons", "Updated"].map((h) => (
                <th key={h} scope="col" className="py-1 pr-3 font-normal">
                  {t(h)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {q.data.courses.map((c) => (
              <tr key={c.ref} className="border-t border-border">
                <td className="py-1 pr-3">
                  <Link to={`${base}/${c.ref}`} className="text-brand underline">
                    {c.title}
                  </Link>{" "}
                  <span className="text-xs text-muted">
                    {c.ref} · {c.level}
                  </span>
                </td>
                <td className="py-1 pr-3">{c.ownerName}</td>
                <td className="py-1 pr-3">
                  {t(AUTHORED_STATUS[c.status])}
                  {c.publishedVersion ? ` · v${c.publishedVersion}` : ""}
                  {c.canEdit ? "" : ` · ${t("read only")}`}
                </td>
                <td className="py-1 pr-3">{c.lessons}</td>
                <td className="py-1 pr-3">{formatCenterDate(c.updatedAt, locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        {q.data.canCreate ? (
          <div className="flex flex-wrap items-center gap-3 rounded-ogc bg-brand-weak px-3 py-2">
            <span className="text-sm">{t("Build a course in four short steps: lessons from a template, paste your vocabulary and questions.")}</span>
            <Link to={`${base}/new`} className="rounded-full bg-brand px-4 py-1.5 text-sm font-semibold text-brand-fg">
              {t("Course wizard")}
            </Link>
          </div>
        ) : null}
        {q.data.canCreate ? (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <input
              aria-label="New course title"
              placeholder={t("New course title")}
              className="min-w-0 flex-1 rounded-ogc border border-border bg-surface px-3 py-2 sm:min-w-64"
              value={title}
              maxLength={120}
              onChange={(e) => setTitle(e.target.value)}
            />
            <input
              aria-label="New course level"
              placeholder={t("Level (A2, B1…)")}
              className="w-32 rounded-ogc border border-border bg-surface px-3 py-2"
              value={level}
              maxLength={20}
              onChange={(e) => setLevel(e.target.value)}
            />
            <Button onClick={() => create.mutate()} disabled={create.isPending}>
              {t("New course")}
            </Button>
          </div>
        ) : (
          <p className="text-xs text-muted">{t("Your access does not include writing courses.")}</p>
        )}
        <Refused r={create.data} />
      </section>
    </Card>
  );
}
