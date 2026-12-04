import { Menu, Tray, nativeImage, type MenuItemConstructorOptions } from 'electron';
import type {
  BackgroundHealthDto,
  BackgroundManagerStatusDto,
} from '../channels';

export interface SystemTrayOptions {
  iconPath: string;
  getStatus: () => BackgroundManagerStatusDto;
  getHealth: () => BackgroundHealthDto;
  onOpen: () => void;
  onOpenRecentSessions: () => void;
  onOpenSettings: () => void;
  onPause: () => Promise<void>;
  onResume: () => Promise<void>;
  onExit: () => void;
  onError?: (message: string, error: unknown) => void;
}

/**
 * Windows system tray entry. The menu is rebuilt from live service status so
 * the user always sees whether monitoring is active or paused.
 */
export class SystemTrayService {
  private tray: Tray | null = null;

  constructor(private readonly options: SystemTrayOptions) {}

  create(): void {
    if (this.tray) {
      this.refresh();
      return;
    }
    const image = loadTrayIcon(this.options.iconPath);
    this.tray = new Tray(image);
    this.tray.on('click', () => this.options.onOpen());
    this.tray.on('double-click', () => this.options.onOpen());
    this.refresh();
  }

  refresh(): void {
    if (!this.tray) return;
    const status = this.options.getStatus();
    const health = this.options.getHealth();
    const monitoringLabel = monitoringSummary(status);
    const healthLabel = health.overall === 'healthy'
      ? 'Healthy'
      : health.overall === 'paused'
        ? 'Paused'
        : health.overall === 'degraded'
          ? 'Needs attention'
          : 'Error';

    const template: MenuItemConstructorOptions[] = [
      {
        label: `Monitoring: ${monitoringLabel}`,
        enabled: false,
      },
      {
        label: `Background health: ${healthLabel}`,
        enabled: false,
      },
      { type: 'separator' },
      {
        label: 'Open AgentVault',
        click: () => this.options.onOpen(),
      },
      {
        label: status.paused ? 'Resume Monitoring' : 'Pause Monitoring',
        click: () => {
          const action = status.paused ? this.options.onResume : this.options.onPause;
          void action().catch((error: unknown) => {
            this.options.onError?.(
              status.paused ? 'Unable to resume monitoring.' : 'Unable to pause monitoring.',
              error,
            );
          });
        },
      },
      {
        label: 'Open Recent Sessions',
        click: () => this.options.onOpenRecentSessions(),
      },
      {
        label: 'Settings',
        click: () => this.options.onOpenSettings(),
      },
      { type: 'separator' },
      {
        label: 'Exit AgentVault',
        click: () => this.options.onExit(),
      },
    ];

    this.tray.setToolTip(`AgentVault — monitoring ${monitoringLabel.toLowerCase()}`);
    this.tray.setContextMenu(Menu.buildFromTemplate(template));
  }

  destroy(): void {
    if (!this.tray) return;
    this.tray.destroy();
    this.tray = null;
  }
}

function monitoringSummary(status: BackgroundManagerStatusDto): string {
  if (status.paused) return 'Paused';
  const monitoring = status.monitoring;
  if (monitoring.status === 'active') {
    return `Active (${monitoring.watchedDirectories} folder${
      monitoring.watchedDirectories === 1 ? '' : 's'
    })`;
  }
  if (monitoring.status === 'error') return 'Error';
  if (monitoring.status === 'paused') return 'Paused';
  return 'Disabled';
}

function loadTrayIcon(iconPath: string) {
  try {
    const image = nativeImage.createFromPath(iconPath);
    if (!image.isEmpty()) {
      return image.resize({ width: 32, height: 32 });
    }
  } catch {
    // Fall through to an empty image; the tray still exposes the menu.
  }
  return nativeImage.createEmpty();
}
