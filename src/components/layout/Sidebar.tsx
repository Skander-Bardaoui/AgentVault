import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  Cpu,
  FileDiff,
  FolderGit2,
  History,
  LayoutDashboard,
  Settings,
  type LucideIcon,
} from 'lucide-react';
import { cx } from '@/lib/cx';
import { agentvault } from '@/lib/api';
import { useMonitoringStatus } from '@/lib/useMonitoringStatus';

interface NavItem {
  label: string;
  to: string;
  icon: LucideIcon;
}

const navItems: NavItem[] = [
  { label: 'Dashboard', to: '/', icon: LayoutDashboard },
  { label: 'Sessions', to: '/sessions', icon: History },
  { label: 'Projects', to: '/projects', icon: FolderGit2 },
  { label: 'AI Agents', to: '/agents', icon: Cpu },
  { label: 'File Activity', to: '/file-activity', icon: FileDiff },
  { label: 'Settings', to: '/settings', icon: Settings },
];

export function Sidebar() {
  const { pathname } = useLocation();
  const { data: watcher } = useMonitoringStatus(8000);
  const [label, setLabel] = useState('v1.6.10-win64');

  useEffect(() => {
    void agentvault.getAppInfo().then((info) => {
      const target = info.platform === 'win32' ? 'win64' : info.arch;
      setLabel(`v${info.version}-${target}`);
    });
  }, []);

  const watcherStatus = watcher?.status ?? 'paused';
  const dotTone =
    watcherStatus === 'active'
      ? 'bg-success'
      : watcherStatus === 'error'
        ? 'bg-error'
        : watcherStatus === 'paused'
          ? 'bg-warning'
          : 'bg-on-surface-variant';
  const statusLabel =
    watcherStatus === 'active'
      ? 'Active'
      : watcherStatus === 'error'
        ? 'Error'
        : watcherStatus === 'paused'
          ? 'Paused'
          : 'Disabled';
  const statusTextTone =
    watcherStatus === 'active'
      ? 'text-success'
      : watcherStatus === 'error'
        ? 'text-error'
        : watcherStatus === 'paused'
          ? 'text-warning'
          : 'text-on-surface-variant';

  return (
    <aside className="flex w-[240px] shrink-0 flex-col justify-between border-r border-outline-variant bg-surface-container-lowest">
      <div className="flex flex-col">
        <div className="flex h-14 items-center gap-2.5 border-b border-outline-variant px-4">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-sm bg-primary-container">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#FDFAFF"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 2L3 7v10l9 5 9-5V7l-9-5z" />
              <path d="M12 22V12" />
              <path d="M21 7l-9 5-9-5" />
            </svg>
          </div>
          <div className="flex flex-col">
            <span className="font-title text-title-md leading-none text-on-surface">AgentVault</span>
            <span className="mt-0.5 font-mono text-mono-sm text-on-surface-variant">
              Local Watcher
            </span>
          </div>
        </div>

        <nav aria-label="Main navigation" className="flex flex-col gap-1 p-3">
          {navItems.map((item) => {
            const isSessions = item.to === '/sessions';
            const active = isSessions
              ? pathname === '/sessions' || pathname.startsWith('/sessions/')
              : pathname === item.to;
            const Icon = item.icon;

            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={cx(
                  'flex items-center gap-2.5 rounded-sm border px-3 py-2 transition-colors duration-state-change',
                  active
                    ? 'border-outline-variant bg-surface-container-high text-on-surface'
                    : 'border-transparent text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface',
                )}
              >
                <Icon
                  className={cx('h-4 w-4 shrink-0', active && 'text-primary')}
                  aria-hidden="true"
                />
                <span className="font-label text-label-lg">{item.label}</span>
              </NavLink>
            );
          })}
        </nav>
      </div>

      <div className="flex flex-col gap-2 border-t border-outline-variant p-3">
        <div className="flex items-center justify-between rounded-sm border border-outline-variant bg-surface-container-low px-2.5 py-2">
          <div className="flex items-center gap-2">
            <span className={cx('h-2 w-2 shrink-0 rounded-full', dotTone)} />
            <span className="font-label text-label-md text-on-surface">Global Watcher</span>
          </div>
          <span className={cx('font-mono text-mono-sm', statusTextTone)}>{statusLabel}</span>
        </div>
        <div className="flex items-center justify-between px-2.5 text-on-surface-variant">
          <span className="font-mono text-mono-sm">{label}</span>
          <span className="font-mono text-mono-sm tabular-nums">SQLite WAL</span>
        </div>
      </div>
    </aside>
  );
}
