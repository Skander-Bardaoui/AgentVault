import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Bell, Settings } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { SearchBar } from '@/components/ui/SearchBar';
import { IconButton } from '@/components/ui/IconButton';
import { cx } from '@/lib/cx';
import { useMonitoringStatus } from '@/lib/useMonitoringStatus';
import { formatNumber } from '@/lib/format';

interface TopBarProps {
  title: string;
}

export function TopBar({ title }: TopBarProps) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const { data: monitoring } = useMonitoringStatus(6000);

  const tone =
    monitoring?.status === 'active'
      ? 'success'
      : monitoring?.status === 'error'
        ? 'error'
        : monitoring?.status === 'paused'
          ? 'warning'
          : 'neutral';
  const label = !monitoring
    ? 'Watcher starting…'
    : monitoring.status === 'active'
      ? `Monitoring ${formatNumber(monitoring.roots.length)} folder${
          monitoring.roots.length === 1 ? '' : 's'
        } · ${formatNumber(monitoring.processedEvents)} events`
      : monitoring.status === 'error'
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

        <IconButton label="Notifications" className="relative">
          <Bell className="h-4 w-4" />
          <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-primary" />
        </IconButton>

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
