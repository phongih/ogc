/*
 * K12-R-3 (owner 25/12): each programme's unit planner template. OGC's starting template follows
 * the IB programmes and GDPT 2018; the programme's coordinator (the academic manager, the school's
 * administrators) switches components on or off, renames them, rewrites hints, chooses what shows
 * "at a glance", adds text components, and can go back to OGC's template.
 */
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { SchoolOverview, UnitComponent, UnitTemplate } from "@ogc/contracts";
import { Button, Card, ErrorState, Spinner } from "../ui";
import { useT } from "../i18n";
import { platformApi } from "./client";
import { useSignedIn } from "./App";
import { Field, INPUT } from "./schoolKit";

export function UnitTemplatesTab({ o }: { o: SchoolOverview }) {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const core = o.programmes;
  const [pid, setPid] = useState(core[0]?.id ?? "");
  const q = useQuery({
    queryKey: ["school", "unit-template", pid],
    queryFn: () => platformApi.unitTemplate(s, pid),
    enabled: !!pid,
  });
  const [tpl, setTpl] = useState<UnitTemplate | null>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    if (q.data) setTpl(structuredClone(q.data.template));
  }, [q.data]);
  if (!pid) return <p className="text-sm text-muted">{t("No programme yet.")}</p>;
  const v = q.data;
  const edit = !!v?.canEdit;
  const setComp = (si: number, ci: number, patch: Partial<UnitComponent>) => {
    if (!tpl) return;
    const n = structuredClone(tpl);
    n.sections[si]!.components[ci] = { ...n.sections[si]!.components[ci]!, ...patch };
    setTpl(n);
    setMsg("");
  };
  const save = async (template: UnitTemplate | null) => {
    const r = await platformApi.saveUnitTemplate(s, pid, template).catch(() => null);
    setMsg(r?.ok ? t("Saved.") : t("Could not save."));
    await qc.invalidateQueries({ queryKey: ["school", "unit-template", pid] });
  };
  return (
    <div className="space-y-4">
      <Card>
        <h2 className="mb-1 font-semibold">{t("Unit planner templates")}</h2>
        <p className="mb-3 text-sm text-muted">
          {t(
            "What teachers fill in when they plan a unit of a course of this programme. Switch components on or off, rename them, rewrite the hints and choose what shows at a glance. OGC's starting template follows the programme; the programme's coordinator adjusts it.",
          )}
        </p>
        <Field label="Programme">
          <select className={INPUT} value={pid} onChange={(e) => setPid(e.target.value)}>
            {core.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        {v ? (
          <p className="mt-2 text-xs text-muted">
            {v.custom ? t("The school's own template.") : t("OGC's starting template.")}{" "}
            {edit ? "" : t("Read-only: the programme's coordinator changes it.")}
          </p>
        ) : null}
      </Card>
      {q.isLoading ? <Spinner label="Loading" /> : null}
      {q.isError ? <ErrorState message="Could not load." onRetry={() => q.refetch()} /> : null}
      {tpl
        ? tpl.sections.map((sec, si) => (
            <Card key={sec.key}>
              <label className="mb-2 flex items-center gap-2 font-semibold">
                <input
                  type="checkbox"
                  disabled={!edit}
                  checked={sec.on}
                  onChange={(e) => {
                    const n = structuredClone(tpl);
                    n.sections[si]!.on = e.target.checked;
                    setTpl(n);
                  }}
                />
                {edit ? (
                  <input
                    className={`${INPUT} max-w-sm`}
                    value={sec.title}
                    maxLength={80}
                    onChange={(e) => {
                      const n = structuredClone(tpl);
                      n.sections[si]!.title = e.target.value;
                      setTpl(n);
                    }}
                  />
                ) : (
                  sec.title
                )}
              </label>
              <ul className="space-y-3 pl-6">
                {sec.components.map((c, ci) => (
                  <li
                    key={c.key}
                    className={`space-y-1 text-sm ${c.on && sec.on ? "" : "opacity-60"}`}
                  >
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        disabled={!edit}
                        checked={c.on}
                        onChange={(e) => setComp(si, ci, { on: e.target.checked })}
                      />
                      <span className="text-xs text-muted">{t(KIND[c.kind])}</span>
                    </label>
                    {edit ? (
                      <div className="grid gap-2 sm:grid-cols-[16rem_1fr]">
                        <input
                          className={INPUT}
                          value={c.title}
                          maxLength={80}
                          onChange={(e) => setComp(si, ci, { title: e.target.value })}
                        />
                        <textarea
                          className={INPUT}
                          rows={2}
                          maxLength={600}
                          value={c.hint}
                          onChange={(e) => setComp(si, ci, { hint: e.target.value })}
                        />
                      </div>
                    ) : (
                      <p>
                        <span className="font-semibold">{c.title}</span>
                        {c.hint ? <span className="text-muted"> — {c.hint}</span> : null}
                      </p>
                    )}
                    <label className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        disabled={!edit}
                        checked={c.glance}
                        onChange={(e) => setComp(si, ci, { glance: e.target.checked })}
                      />
                      {t("Show at a glance")}
                    </label>
                  </li>
                ))}
              </ul>
              {edit ? (
                <Button
                  variant="ghost"
                  onClick={() => {
                    const n = structuredClone(tpl);
                    const used = new Set(n.sections.flatMap((x) => x.components.map((y) => y.key)));
                    let k = 1;
                    while (used.has(`custom_${k}`)) k++;
                    n.sections[si]!.components.push({
                      key: `custom_${k}`,
                      kind: "text",
                      title: t("New component"),
                      hint: "",
                      on: true,
                      glance: false,
                    });
                    setTpl(n);
                  }}
                >
                  {t("+ Text component")}
                </Button>
              ) : null}
            </Card>
          ))
        : null}
      {edit && tpl ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => void save(tpl)}>{t("Save the template")}</Button>
          {v?.custom ? (
            <Button
              variant="ghost"
              onClick={() => {
                if (
                  window.confirm(
                    t("Go back to OGC's starting template? Units keep what they wrote."),
                  )
                )
                  void save(null);
              }}
            >
              {t("Back to OGC's template")}
            </Button>
          ) : null}
          {msg ? <span className="text-sm text-muted">{msg}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

const KIND: Record<UnitComponent["kind"], string> = {
  text: "Text",
  checklist: "Choices",
  standards: "Standards of the subject",
  lessons: "Lessons of the course",
};
