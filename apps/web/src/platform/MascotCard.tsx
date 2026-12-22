// C-5 (owner 21/12): the school's mascot on its learners' lessons — a name and a picture. Without
// one, learners meet Ogi, OGC's owl. Staff with brand:manage set it (Brand → Mascot).
// BR-1 (owner 22/12): and a picture and up to four lines for each mood — welcome, thinking,
// encouraging, celebrating — with a preview of the lesson bubble.
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MASCOT_MOODS, type MascotMood, type SchoolMascot } from "@ogc/contracts";
import { Button } from "../ui";
import { useT } from "../i18n";
import { OgiOwl } from "../features/learner/Mascot";
import { Card as ToneCard } from "./pages/DashboardPage";
import { platformApi } from "./client";
import { shrinkImage } from "./appearance/AppearanceDialog";
import { useSignedIn } from "./App";
import { useLibraryImage } from "./brand";

type Moods = NonNullable<SchoolMascot["moods"]>;
type MoodDraft = { imageId: string | null; lines: string[] };

export const MOOD_INFO: Record<
  MascotMood,
  { label: string; when: string; emoji: string; sample: string }
> = {
  welcome: {
    label: "Welcome",
    when: "At the start of a lesson or a word practice",
    emoji: "👋",
    sample: "Hi, explorer! Ready for a new discovery?",
  },
  thinking: {
    label: "Thinking",
    when: "While the learner reads and works",
    emoji: "🤔",
    sample: "Take your time — read it once more.",
  },
  encouraging: {
    label: "Encouraging",
    when: "After an answer, to keep going",
    emoji: "💪",
    sample: "Nice thinking! Keep exploring!",
  },
  celebrating: {
    label: "Celebrating",
    when: "When a lesson or practice is finished",
    emoji: "🎉",
    sample: "Wonderful! You finished this lesson.",
  },
};
const TONE: Record<MascotMood, 0 | 1 | 2 | 3> = {
  welcome: 0,
  thinking: 1,
  encouraging: 3,
  celebrating: 2,
};
const blank = (): MoodDraft => ({ imageId: null, lines: ["", "", "", ""] });
const draftOf = (m?: Moods): Record<MascotMood, MoodDraft> =>
  Object.fromEntries(
    MASCOT_MOODS.map((k) => {
      const d = m?.[k];
      return [
        k,
        d ? { imageId: d.imageId, lines: [...d.lines, "", "", "", ""].slice(0, 4) } : blank(),
      ];
    }),
  ) as Record<MascotMood, MoodDraft>;

function Picture({ id, name, className }: { id: string | null; name: string; className: string }) {
  const url = useLibraryImage(id);
  return url ? (
    <img src={url} alt={name} className={`${className} object-contain`} />
  ) : (
    <OgiOwl className={className} />
  );
}

function UploadButton({
  label,
  onFile,
  busy,
}: {
  label: string;
  onFile: (f: File) => void;
  busy: boolean;
}) {
  const t = useT();
  return (
    <label className="relative cursor-pointer rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-semibold hover:bg-surface-2">
      {t(busy ? "Uploading…" : label)}
      <input
        type="file"
        accept="image/png,image/webp,image/jpeg"
        aria-label={t(label)}
        className="absolute inset-0 cursor-pointer opacity-0"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = "";
        }}
      />
    </label>
  );
}

export function MascotStudio() {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["mascot", s.principalId], queryFn: () => platformApi.mascot(s) });
  const [name, setName] = useState("");
  const [imageId, setImageId] = useState<string | null>(null);
  const [moods, setMoods] = useState(draftOf());
  const [show, setShow] = useState<MascotMood>("welcome");
  const [uploading, setUploading] = useState<string | null>(null);
  useEffect(() => {
    if (q.data) {
      setName(q.data.name);
      setImageId(q.data.imageId);
      setMoods(draftOf(q.data.moods));
    }
  }, [q.data]);
  const save = useMutation({
    mutationFn: (m: Parameters<typeof platformApi.setMascot>[1]) => platformApi.setMascot(s, m),
    onSuccess: () => qc.invalidateQueries(),
  });
  const upload = async (slot: string, f: File, done: (id: string) => void) => {
    setUploading(slot);
    try {
      done((await platformApi.uploadMediaImage(s, await shrinkImage(f, { keepAlpha: true }))).id);
    } finally {
      setUploading(null);
    }
  };
  if (!q.data) return null;
  const can = q.data.canManage;
  const shown = name.trim() || "Ogi";
  const setMood = (k: MascotMood, d: Partial<MoodDraft>) =>
    setMoods((m) => ({ ...m, [k]: { ...m[k], ...d } }));
  const payload = () => ({
    name: name.trim(),
    imageId,
    moods: Object.fromEntries(
      MASCOT_MOODS.map((k) => [
        k,
        { imageId: moods[k].imageId, lines: moods[k].lines.map((l) => l.trim()).filter(Boolean) },
      ]).filter(([, d]) => (d as MoodDraft).imageId || (d as MoodDraft).lines.length),
    ) as Moods,
  });
  const previewLine = moods[show].lines.find((l) => l.trim()) ?? t(MOOD_INFO[show].sample);
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[1fr_20rem]">
      <div className="space-y-5">
        <ToneCard
          title="Mascot"
          sub={t(
            "Your mascot cheers learners on in every lesson. Without one, they meet Ogi, OGC's owl.",
          )}
          glyph="star"
          tone={1}
        >
          <div className="flex flex-wrap items-center gap-5">
            <div className="h-28 w-28 shrink-0 rounded-2xl bg-surface-2 p-2">
              <Picture id={imageId} name={shown} className="h-full w-full" />
            </div>
            {can ? (
              <div className="min-w-[14rem] flex-1 space-y-2">
                <label className="block">
                  <span className="text-xs text-muted">{t("Name")}</span>
                  <input
                    className="w-full rounded-full border border-border bg-surface px-4 py-2"
                    maxLength={40}
                    placeholder="Ogi"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <UploadButton
                    label="Upload a picture"
                    busy={uploading === "main"}
                    onFile={(f) => void upload("main", f, setImageId)}
                  />
                  {imageId ? (
                    <button
                      type="button"
                      className="text-xs font-medium text-muted hover:underline"
                      onClick={() => setImageId(null)}
                    >
                      {t("Remove the picture")}
                    </button>
                  ) : null}
                </div>
                <p className="text-xs text-muted">
                  {t("A PNG with a transparent background looks best.")}
                </p>
              </div>
            ) : (
              <p className="text-sm">{shown}</p>
            )}
          </div>
        </ToneCard>
        <div className="grid gap-4 md:grid-cols-2">
          {MASCOT_MOODS.map((k) => {
            const info = MOOD_INFO[k];
            const d = moods[k];
            return (
              <ToneCard
                key={k}
                title={`${info.emoji} ${t(info.label)}`}
                sub={t(info.when)}
                glyph="star"
                tone={TONE[k]}
              >
                <section aria-label={t(info.label)} className="space-y-3 text-sm">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setShow(k)}
                      className="h-20 w-20 shrink-0 rounded-2xl bg-surface-2 p-1.5"
                      aria-label={t("Preview {mood}", { mood: t(info.label) })}
                    >
                      <Picture id={d.imageId ?? imageId} name={shown} className="h-full w-full" />
                    </button>
                    {can ? (
                      <div className="space-y-1.5">
                        <UploadButton
                          label="Picture for this mood"
                          busy={uploading === k}
                          onFile={(f) => void upload(k, f, (id) => setMood(k, { imageId: id }))}
                        />
                        <p className="text-xs text-muted">
                          {d.imageId ? (
                            <button
                              type="button"
                              className="font-medium hover:underline"
                              onClick={() => setMood(k, { imageId: null })}
                            >
                              {t("Use the main picture")}
                            </button>
                          ) : (
                            t("Uses the main picture")
                          )}
                        </p>
                      </div>
                    ) : null}
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-xs text-muted">
                      {t("Lines (up to 4, one is picked each time)")}
                    </p>
                    {d.lines.map((l, i) => (
                      <input
                        key={i}
                        aria-label={t("{mood} line {n}", { mood: t(info.label), n: i + 1 })}
                        className="w-full rounded-ogc border border-border bg-surface px-3 py-1.5"
                        maxLength={120}
                        placeholder={i === 0 ? t(info.sample) : ""}
                        value={l}
                        disabled={!can}
                        onFocus={() => setShow(k)}
                        onChange={(e) =>
                          setMood(k, {
                            lines: d.lines.map((x, j) => (j === i ? e.target.value : x)),
                          })
                        }
                      />
                    ))}
                  </div>
                </section>
              </ToneCard>
            );
          })}
        </div>
        {can ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              disabled={!name.trim() || save.isPending}
              onClick={() => save.mutate(payload())}
            >
              {t("Save the mascot")}
            </Button>
            {q.data.name ? (
              <Button variant="ghost" disabled={save.isPending} onClick={() => save.mutate(null)}>
                {t("Use Ogi")}
              </Button>
            ) : null}
            {!name.trim() ? (
              <span className="text-xs text-muted">{t("Give your mascot a name to save it.")}</span>
            ) : null}
            {save.isSuccess ? (
              <span role="status" className="text-sm text-muted">
                {t("Saved.")}
              </span>
            ) : null}
            {save.isError ? (
              <span role="alert" className="text-sm text-danger">
                {t("Could not save the mascot.")}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      <aside aria-label={t("Live preview")} className="space-y-3 lg:sticky lg:top-20">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">
          {t("Live preview")}
        </p>
        <div className="ogc-learn-sky space-y-3 rounded-[1.75rem] p-5">
          <div className="flex flex-col items-center gap-2 text-center">
            <div className="ogc-mascot-bob h-32 w-32">
              <Picture id={moods[show].imageId ?? imageId} name={shown} className="h-full w-full" />
            </div>
            <p className="ogc-bubble relative w-full rounded-2xl border-2 border-[#0b1f4b] bg-surface px-4 py-2.5 font-brand text-sm font-semibold leading-snug dark:border-border">
              {previewLine}
            </p>
            <p className="text-xs font-semibold">{shown}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {MASCOT_MOODS.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={show === k}
              onClick={() => setShow(k)}
              className={`rounded-full border px-3 py-1 text-xs ${show === k ? "border-brand bg-brand-weak font-semibold" : "border-border bg-surface"}`}
            >
              {MOOD_INFO[k].emoji} {t(MOOD_INFO[k].label)}
            </button>
          ))}
        </div>
      </aside>
    </div>
  );
}
