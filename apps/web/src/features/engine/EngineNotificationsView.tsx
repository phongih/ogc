/*
 * In-app notifications from the Decision Engine, for the teacher or the center staff viewing.
 * Shown only when there is something unread (no empty section). Shared by the demo (mock) and the
 * Platform (API) through NotificationsApi.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatCenterDateTime } from "../../lib/centerTime";
import { Button, Card } from "../../ui";
import { useNotificationsApi } from "./engineApi";
import { useI18n } from "../../i18n";

const SHOWN = 5;

export function EngineNotificationsView() {
  const { t, locale } = useI18n();
  const api = useNotificationsApi();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [...api.key], queryFn: () => api.list() });
  const read = useMutation({
    mutationFn: (id: string) => api.markRead(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...api.key] }),
  });
  const unread = (q.data ?? []).filter((n) => !n.read);
  if (unread.length === 0) return null;
  return (
    <section aria-label="Notifications" className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-medium">{t("Notifications ({n})", { n: unread.length })}</h2>
        <Button variant="ghost" onClick={() => read.mutate("all")}>
          {t("Mark all read")}
        </Button>
      </div>
      <ul className="space-y-2">
        {unread.slice(0, SHOWN).map((n) => (
          <li key={n.id}>
            <Card className="flex flex-wrap items-start justify-between gap-2 text-sm">
              <span>
                <span className="font-medium">{n.priority}</span> · {n.text}{" "}
                <span className="text-xs text-muted">· {formatCenterDateTime(n.at, locale)}</span>
              </span>
              <Button variant="ghost" onClick={() => read.mutate(n.id)}>
                {t("Mark read")}
              </Button>
            </Card>
          </li>
        ))}
      </ul>
      {unread.length > SHOWN ? (
        <p className="text-xs text-muted">{t("and {n} more", { n: unread.length - SHOWN })}</p>
      ) : null}
    </section>
  );
}
