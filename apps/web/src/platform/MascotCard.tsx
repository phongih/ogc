// C-5 (owner 21/12): the school's mascot on its learners' lessons — a name and a picture. Without
// one, learners meet Ogi, OGC's owl. Staff with brand:manage set it (Brand page).
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card } from "../ui";
import { useT } from "../i18n";
import { OgiOwl } from "../features/learner/Mascot";
import { platformApi } from "./client";
import { shrinkImage } from "./appearance/AppearanceDialog";
import { useSignedIn } from "./App";

export function MascotCard() {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["mascot", s.principalId], queryFn: () => platformApi.mascot(s) });
  const [name, setName] = useState("");
  const [imageId, setImageId] = useState<string | null>(null);
  useEffect(() => {
    if (q.data) {
      setName(q.data.name);
      setImageId(q.data.imageId);
    }
  }, [q.data]);
  const img = useQuery({
    queryKey: ["media-image", imageId],
    queryFn: () => platformApi.mediaImageUrl(s, imageId!),
    enabled: !!imageId,
    staleTime: Infinity,
  });
  const save = useMutation({
    mutationFn: (m: { name: string; imageId: string | null } | null) => platformApi.setMascot(s, m),
    onSuccess: () => qc.invalidateQueries(),
  });
  const upload = useMutation({
    mutationFn: async (f: File) => (await platformApi.uploadMediaImage(s, await shrinkImage(f))).id,
    onSuccess: (id) => setImageId(id),
  });
  if (!q.data) return null;
  const m = q.data;
  return (
    <Card className="space-y-3">
      <h2 className="text-base font-medium">{t("Mascot")}</h2>
      <p className="text-sm text-muted">
        {t("Your mascot cheers learners on in every lesson. Without one, they meet Ogi, OGC's owl.")}
      </p>
      <div className="flex flex-wrap items-center gap-5">
        <div className="h-28 w-28 shrink-0 rounded-2xl bg-surface-2 p-2">
          {img.data ? <img src={img.data} alt={name} className="h-full w-full object-contain" /> : <OgiOwl className="h-full w-full" />}
        </div>
        {m.canManage ? (
          <div className="min-w-[14rem] flex-1 space-y-2">
            <label className="block">
              <span className="text-xs text-muted">{t("Name")}</span>
              <input className="w-full rounded-full border border-border bg-surface px-4 py-2" maxLength={40} placeholder="Ogi" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <label className="cursor-pointer rounded-full border border-border bg-surface px-4 py-2 text-sm font-semibold hover:bg-surface-2">
                {t(upload.isPending ? "Uploading…" : "Upload a picture")}
                <input
                  type="file"
                  accept="image/png,image/webp,image/jpeg"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) upload.mutate(f);
                    e.target.value = "";
                  }}
                />
              </label>
              {imageId ? (
                <button type="button" className="text-xs font-medium text-muted hover:underline" onClick={() => setImageId(null)}>
                  {t("Remove the picture")}
                </button>
              ) : null}
            </div>
            <p className="text-xs text-muted">{t("A PNG with a transparent background looks best.")}</p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button disabled={!name.trim() || save.isPending} onClick={() => save.mutate({ name: name.trim(), imageId })}>
                {t("Save")}
              </Button>
              {m.name ? (
                <Button variant="ghost" disabled={save.isPending} onClick={() => save.mutate(null)}>
                  {t("Use Ogi")}
                </Button>
              ) : null}
            </div>
            {save.isSuccess ? <p role="status" className="text-sm text-muted">{t("Saved.")}</p> : null}
          </div>
        ) : (
          <p className="text-sm">{m.name || "Ogi"}</p>
        )}
      </div>
    </Card>
  );
}
