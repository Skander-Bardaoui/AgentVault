import { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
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
import { useUpdateState } from '@/lib/useUpdateState';
import { BrandMark } from '@/components/brand/BrandMark';
import type { UpdateStateDto } from '@/types/agentvault';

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

function updateSummary(
  state: UpdateStateDto | null,
): { label: string; dot: string; text: string } | null {
  switch (state?.status) {
    case 'checking':
      return {
        label: 'Checking for updates…',
        dot: 'bg-on-surface-variant',
        text: 'text-on-surface-variant',
      };
    case 'available':
      return {
        label: 'Downloading update…',
        dot: 'bg-warning',
        text: 'text-warning',
      };
    case 'downloading':
      return {
        label: `Downloading ${state.progressPercent ?? 0}%`,
        dot: 'bg-warning',
        text: 'text-warning',
      };
    case 'downloaded':
      return {
        label: `Update ${state.latestVersion ?? ''} ready`.trim(),
        dot: 'bg-success',
        text: 'text-success',
      };
    case 'not-available':
      return { label: 'Up to date', dot: 'bg-success', text: 'text-success' };
    case 'error':
      return { label: 'Update check failed', dot: 'bg-error', text: 'text-error' };
    default:
      return null;
  }
}

export function Sidebar() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { data: watcher } = useMonitoringStatus(8000);
  const { state: updateState } = useUpdateState();
  const [label, setLabel] = useState('v1.6.17-win64');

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
  const update = updateSummary(updateState);

  return (
    <aside className="flex w-[240px] shrink-0 flex-col justify-between border-r border-outline-variant bg-surface-container-lowest">
      <div className="flex flex-col">
        <div className="flex h-14 items-center gap-2.5 border-b border-outline-variant px-4">
          <BrandMark size={28} className="shrink-0" />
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
        {update ? (
          <button
            type="button"
            onClick={() => navigate('/settings')}
            className={cx(
              'flex items-center gap-1.5 px-2.5 text-left font-mono text-mono-sm transition-colors duration-state-change hover:underline',
              update.text,
            )}
            title="Open update settings"
          >
            <span
              className={cx('h-1.5 w-1.5 shrink-0 rounded-full', update.dot)}
              aria-hidden="true"
            />
            <span className="truncate">{update.label}</span>
          </button>
        ) : null}
      </div>
    </aside>
  );
}
