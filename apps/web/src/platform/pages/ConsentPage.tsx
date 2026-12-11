// Guardian consent (A2b-3, OGC-ADR-047 §6): the exact text, and one "I agree" per child. The hash
// of the text shown travels with the consent; IIOS and the kernel refuse a text that changed.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card, ErrorState, PageHeader, Spinner } from "../../ui";
import { ApiError, platformApi } from "../client";
import { useSession } from "../App";

export function ConsentPage() {
  const { session } = useSession();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["consent", session?.principalId],
    queryFn: () => platformApi.consent(session!),
    enabled: !!session,
  });
  const give = useMutation({
    mutationFn: (learnerId: string) =>
      platformApi.giveConsent(session!, learnerId, q.data!.text!.version, q.data!.text!.sha256),
    onSettled: () => qc.invalidateQueries({ queryKey: ["consent"] }),
  });
  if (q.isLoading) return <Spinner label="Loading consent" />;
  if (q.isError)
    return <ErrorState message="Could not load the consent page." onRetry={() => q.refetch()} />;
  const v = q.data;
  if (!v?.text)
    return (
      <section>
        <PageHeader title="Consent" />
        <Card>
          <p className="text-sm">The center has not published its consent text yet.</p>
        </Card>
      </section>
    );
  const changed = give.error instanceof ApiError && give.error.status === 409;
  return (
    <section>
      <PageHeader
        title="Consent"
        subtitle={`Version ${v.text.version}. Please read it in full before agreeing.`}
      />
      <Card className="mb-4">
        <div className="whitespace-pre-wrap text-sm leading-relaxed" data-testid="consent-text">
          {v.text.body}
        </div>
      </Card>
      {v.learners.length === 0 ? (
        <p className="text-sm">No child is linked to your account yet. Please contact the center.</p>
      ) : (
        <ul className="space-y-2">
          {v.learners.map((l) => (
            <li key={l.id}>
              <Card className="flex items-center justify-between gap-4">
                <span>{l.name}</span>
                {l.consented ? (
                  <span className="text-sm text-muted">Consent given</span>
                ) : (
                  <Button disabled={give.isPending} onClick={() => give.mutate(l.id)}>
                    I agree for {l.name}
                  </Button>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
      {give.isError ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {changed
            ? "The consent text was just updated. The page has been reloaded — please read it again."
            : "Your consent could not be recorded. Please try again or contact the center."}
        </p>
      ) : null}
    </section>
  );
}
