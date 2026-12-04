import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, MessageSquare, Search as SearchIcon } from 'lucide-react';
import { TopBar } from '@/components/layout/TopBar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { SearchBar } from '@/components/ui/SearchBar';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/AsyncState';
import { db, unwrap } from '@/lib/api';
import { useAsync, useDebouncedValue } from '@/lib/useAsync';
import { formatNumber, formatRelativeTime, promptTitle } from '@/lib/format';

const PAGE_SIZE = 20;

export function Search() {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlQuery = searchParams.get('q') ?? '';
  const [query, setQuery] = useState(urlQuery);
  const [offset, setOffset] = useState(0);
  const debouncedQuery = useDebouncedValue(query.trim(), 300);

  useEffect(() => {
    setQuery(urlQuery);
  }, [urlQuery]);

  useEffect(() => {
    setOffset(0);
  }, [debouncedQuery]);

  const results = useAsync(async () => {
    if (debouncedQuery.length === 0) {
      return null;
    }
    return unwrap(
      db.search(debouncedQuery, { limit: PAGE_SIZE, offset }),
    );
  }, [debouncedQuery, offset]);

  const submit = (value: string) => {
    const trimmed = value.trim();
    const next = new URLSearchParams(searchParams);
    if (trimmed) {
      next.set('q', trimmed);
    } else {
      next.delete('q');
    }
    setSearchParams(next, { replace: true });
  };

  const data = results.data;
  const prompts = data?.prompts ?? [];
  const totalPrompts = data?.totalPrompts ?? 0;
  const page = Math.floor(offset / PAGE_SIZE) + 1;
  const pageCount = Math.max(1, Math.ceil(totalPrompts / PAGE_SIZE));
  const firstIndex = totalPrompts === 0 ? 0 : offset + 1;
  const lastIndex = Math.min(offset + prompts.length, totalPrompts);

  return (
    <>
      <TopBar title="Search" />

      <main className="flex flex-1 flex-col gap-5 overflow-y-auto p-6">
        <section aria-label="Search conversations" className="flex max-w-3xl flex-col gap-2">
          <SearchBar
            ariaLabel="Search prompts and responses"
            placeholder="Search prompt and response text…"
            value={query}
            onChange={setQuery}
            onSubmit={submit}
          />
          <span className="font-body text-body-sm text-on-surface-variant">
            Searches stored prompt and response text locally. Press Enter to search.
          </span>
        </section>

        {debouncedQuery.length === 0 ? (
          <EmptyState message="Enter a query to search prompts and responses across captured sessions." />
        ) : results.error ? (
          <ErrorState message={results.error.message} onRetry={results.reload} />
        ) : results.loading && !data ? (
          <LoadingState label="Searching the local vault…" />
        ) : data ? (
          <>
            <section aria-label="Search summary" className="flex flex-wrap items-center gap-3">
              <Badge tone="plain">
                {formatNumber(totalPrompts)} prompt{totalPrompts === 1 ? '' : 's'} matched
              </Badge>
              <Badge tone="neutral">
                {formatNumber(data.totalSessions)} session{data.totalSessions === 1 ? '' : 's'}
              </Badge>
              {results.loading ? <Badge tone="warning">Refreshing…</Badge> : null}
              <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                Showing {firstIndex}–{lastIndex} of {formatNumber(totalPrompts)}
              </span>
            </section>

            <section aria-label="Session matches" className="flex flex-col gap-2">
              {data.sessions.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {data.sessions.map((session) => (
                    <Link
                      key={session.id}
                      to={`/sessions/${session.id}`}
                      className="flex max-w-96 items-center gap-2 rounded-sm border border-outline-variant bg-surface-container px-3 py-1.5 hover:border-primary/40 hover:bg-surface-container-high"
                    >
                      <span className="truncate font-body text-body-sm text-on-surface">
                        {session.title}
                      </span>
                      <span className="shrink-0 font-mono text-mono-sm text-on-surface-variant">
                        {session.agentName ?? 'Unknown agent'}
                      </span>
                    </Link>
                  ))}
                </div>
              ) : null}
            </section>

            <section aria-label="Prompt matches" className="flex flex-col gap-2.5">
              {prompts.length > 0 ? (
                prompts.map((hit) => (
                  <article
                    key={hit.promptId}
                    className="flex flex-col gap-2 rounded-md border border-outline-variant bg-surface-container p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <MessageSquare className="h-3.5 w-3.5 shrink-0 text-on-surface-variant" />
                        <Link
                          to={`/sessions/${hit.sessionId}`}
                          className="truncate font-title text-title-md text-on-surface hover:text-primary"
                        >
                          {hit.sessionTitle}
                        </Link>
                        <span className="shrink-0 font-mono text-mono-sm tabular-nums text-on-surface-variant">
                          #{hit.sequenceNumber}
                        </span>
                        <Badge tone={hit.matchField === 'prompt' ? 'tertiary' : 'secondary'}>
                          {hit.matchField === 'prompt' ? 'Prompt match' : 'Response match'}
                        </Badge>
                      </div>
                      <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                        {formatRelativeTime(hit.sentAt)}
                      </span>
                    </div>

                    <p className="line-clamp-2 font-body text-body-md text-on-surface">
                      {promptTitle(hit.promptText)}
                    </p>
                    {hit.responseTextPreview ? (
                      <p className="line-clamp-3 whitespace-pre-wrap rounded-xs border border-outline-variant bg-surface-container-lowest p-2.5 font-body text-body-sm text-on-surface-variant">
                        {hit.responseTextPreview}
                      </p>
                    ) : (
                      <span className="font-body text-body-sm text-on-surface-variant">
                        No response recorded.
                      </span>
                    )}
                  </article>
                ))
              ) : (
                <div className="flex flex-col items-center gap-2 py-10">
                  <SearchIcon className="h-5 w-5 text-on-surface-variant" />
                  <p className="font-body text-body-md text-on-surface-variant">
                    No prompts or responses matched “{debouncedQuery}”.
                  </p>
                </div>
              )}
            </section>

            {totalPrompts > PAGE_SIZE ? (
              <nav aria-label="Search pagination" className="flex items-center justify-end gap-2">
                <Button
                  size="sm"
                  disabled={offset === 0 || results.loading}
                  icon={<ChevronLeft className="h-3.5 w-3.5" />}
                  onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                >
                  Previous
                </Button>
                <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                  Page {page} of {pageCount}
                </span>
                <Button
                  size="sm"
                  disabled={!data.hasMore || results.loading}
                  onClick={() => setOffset(offset + PAGE_SIZE)}
                >
                  Next
                  <ChevronRight className="ml-1 h-3.5 w-3.5" />
                </Button>
              </nav>
            ) : null}
          </>
        ) : null}
      </main>
    </>
  );
}
