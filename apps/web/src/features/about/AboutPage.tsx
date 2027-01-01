import { useQuery } from '@tanstack/react-query';
import { api, queryKeys } from '@/shared/api/client';
import { PageHeader } from '@/shared/ui/page';
import { CreditLogo } from '@/shared/ui/credit-logo';
import { ListSkeleton, LoadError } from '@/shared/ui/states';

/**
 * About NYAAI and its sources: every place the library's documents come from, with the credit its terms ask for and
 * any logo they require. Indian Kanoon's terms ask for the "powered by IKanoon" logo in a prominent place such as an
 * About page when its documents are the basis of AI answers (migration 0041); research and topic answers are.
 */
export function AboutPage() {
  const q = useQuery({ queryKey: queryKeys.sourceCredits, queryFn: api.sourceCredits });
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <PageHeader
        title="About NYAAI"
        description="NYAAI answers from a library of law: Acts, the Constitution and judgments. Every line it writes is checked against the words of these documents, and each one carries the credit its publisher asks for."
      />
      <section aria-labelledby="sources" className="rounded-card border border-border bg-surface p-5">
        <h2 id="sources" className="font-semibold">
          Where the library's documents come from
        </h2>
        <p className="mt-1 max-w-prose text-sm text-muted">
          Research answers, topic answers and lectures are written from these documents.
        </p>
        {q.isPending && <ListSkeleton label="Loading the sources" className="mt-4" />}
        {q.isError && <LoadError what="The list of sources" onRetry={() => void q.refetch()} />}
        {q.data && (
          <ul className="mt-4 divide-y divide-border">
            {q.data.sources.map((s) => (
              <li key={`${s.credit}|${s.creditLogo ?? ''}`} className="flex flex-wrap items-center gap-4 py-3 text-sm">
                <CreditLogo name={s.creditLogo} />
                <span className="min-w-0 flex-1">{s.credit}</span>
                <span className="text-xs text-muted">
                  {s.works.toLocaleString()} {s.works === 1 ? 'document' : 'documents'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
