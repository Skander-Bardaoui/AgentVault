import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Bell, Settings } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { SearchBar } from '@/components/ui/SearchBar';
import { IconButton } from '@/components/ui/IconButton';
import { cx } from '@/lib/cx';
import { agentvault, unwrap } from '@/lib/api';
import { useAsync } from '@/lib/useAsync';
import { useMonitoringStatus } from '@/lib/useMonitoringStatus';
import { formatNumber, formatRelativeTime } from '@/lib/format';
import { operationLabel } from '@/lib/labels';

const NOTIFICATIONS_SEEN_KEY = 'agentvault.notificationsSeenAt';
const NOTIFICATIONS_POLL_MS = 10_000;

interface TopBarProps {
  title: string;
}

export function TopBar({ title }: TopBarProps) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const { data: monitoringStatus } = useMonitoringStatus(6000);

  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const notificationsRef = useRef<HTMLDivElement>(null);
  const recent = useAsync(() => unwrap(agentvault.monitoring.getRecentActivity(8)), []);
  const { reload: reloadRecent } = recent;
  const latestActivity = recent.data?.[0] ?? null;
  const [seenAt, setSeenAt] = useState<string | null>(() =>
    window.localStorage.getItem(NOTIFICATIONS_SEEN_KEY),
  );
  const hasUnseen =
    latestActivity !== null &&
    (seenAt === null || Date.parse(latestActivity.timestamp) > Date.parse(seenAt));

  useEffect(() => {
    const timer = window.setInterval(reloadRecent, NOTIFICATIONS_POLL_MS);
    return () => window.clearInterval(timer);
  }, [reloadRecent]);

  useEffect(() => {
    if (!notificationsOpen) return;
    reloadRecent();
    const closeOnOutside = (event: MouseEvent) => {
      if (!notificationsRef.current?.contains(event.target as Node)) {
        setNotificationsOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNotificationsOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [notificationsOpen, reloadRecent]);

  useEffect(() => {
    if (!notificationsOpen || !latestActivity) return;
    setSeenAt(latestActivity.timestamp);
    window.localStorage.setItem(NOTIFICATIONS_SEEN_KEY, latestActivity.timestamp);
  }, [notificationsOpen, latestActivity]);

  const tone =
    monitoringStatus?.status === 'active'
      ? 'success'
      : monitoringStatus?.status === 'error'
        ? 'error'
        : monitoringStatus?.status === 'paused'
          ? 'warning'
          : 'neutral';
  const label = !monitoringStatus
    ? 'Watcher starting…'
    : monitoringStatus.status === 'active'
      ? `Monitoring ${formatNumber(monitoringStatus.roots.length)} folder${
          monitoringStatus.roots.length === 1 ? '' : 's'
        } · ${formatNumber(monitoringStatus.processedEvents)} events`
      : monitoringStatus.status === 'error'
        ? 'Watcher needs attention'
        : 'Monitoring paused';

  return (
    <header className="flex h-14 shrink-0 items-center justify-between border-b border-outline-variant bg-surface px-6">
      <div className="flex items-center gap-3">
        <h1 className="font-headline text-headline-md text-on-surface">{title}</h1>
        <Badge tone={tone} dot>
          {label}
        </Badge>
      </div>

      <div className="flex items-center gap-2.5">
        <SearchBar
          ariaLabel="Search sessions, files, or prompts"
          placeholder="Search sessions, files, prompts..."
          shortcut="Ctrl+K"
          value={query}
          onChange={setQuery}
          onSubmit={(value) => {
            const trimmed = value.trim();
            if (!trimmed) return;
            navigate(`/search?q=${encodeURIComponent(trimmed)}`);
            setQuery('');
          }}
        />

        <div ref={notificationsRef} className="relative">
          <IconButton
            label="Notifications"
            className="relative"
            active={notificationsOpen}
            aria-expanded={notificationsOpen}
            onClick={() => setNotificationsOpen((open) => !open)}
          >
            <Bell className="h-4 w-4" />
            {hasUnseen ? (
              <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-primary" />
            ) : null}
          </IconButton>

          {notificationsOpen ? (
            <div
              role="dialog"
              aria-label="Recent activity"
              className="absolute right-0 top-10 z-50 w-80 overflow-hidden rounded-md border border-outline-variant bg-surface-container shadow-lg"
            >
              <div className="flex items-center justify-between border-b border-outline-variant bg-surface-container-low px-4 py-2.5">
                <span className="font-label text-label-lg text-on-surface">Notifications</span>
                <Link
                  to="/settings#notifications-enabled"
                  className="font-label text-label-sm text-primary hover:underline"
                  onClick={() => setNotificationsOpen(false)}
                >
                  Settings
                </Link>
              </div>

              {recent.data?.length ? (
                <ul className="max-h-80 overflow-y-auto py-1">
                  {recent.data.map((activity) => (
                    <li key={activity.id}>
                      <button
                        type="button"
                        className="flex w-full flex-col gap-0.5 px-4 py-2 text-left transition-colors duration-state-change hover:bg-surface-container-high"
                        onClick={() => {
                          setNotificationsOpen(false);
                          navigate('/file-activity');
                        }}
                      >
                        <span className="flex items-baseline justify-between gap-3">
                          <span className="truncate font-body text-body-md text-on-surface">
                            {activity.fileName}
                          </span>
                          <span className="shrink-0 font-mono text-mono-sm tabular-nums text-on-surface-variant">
                            {formatRelativeTime(activity.timestamp)}
                          </span>
                        </span>
                        <span
                          className={cx(
                            'font-body text-body-sm',
                            activity.operation === 'deleted'
                              ? 'text-error'
                              : 'text-on-surface-variant',
                          )}
                        >
                          {operationLabel[activity.operation]}
                          {activity.projectName ? ` · ${activity.projectName}` : ''}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-4 py-6 font-body text-body-sm text-on-surface-variant">
                  {recent.loading && !recent.data
                    ? 'Loading recent activity…'
                    : 'No activity captured yet. File changes in monitored folders appear here.'}
                </p>
              )}
            </div>
          ) : null}
        </div>

        <Link
          to="/settings"
          aria-label="Settings"
          className={cx(
            'inline-flex h-8 w-8 items-center justify-center rounded-sm border border-outline-variant transition-colors duration-state-change',
            pathname === '/settings'
              ? 'bg-surface-container-high text-primary'
              : 'bg-surface-container text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface',
          )}
        >
          <Settings className="h-4 w-4" />
        </Link>
      </div>
    </header>
  );
}
