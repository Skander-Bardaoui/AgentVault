import type { DatabaseService } from '../db/database';
import {
  loadBackgroundSettings,
  notificationEnabled,
  type BackgroundNotificationType,
} from './settings';

export interface NotificationPayload {
  title: string;
  body: string;
  onClick?: () => void;
}

export interface NotificationAdapter {
  isSupported(): boolean;
  show(payload: NotificationPayload): void;
}

export interface BackgroundNotificationInput {
  type: BackgroundNotificationType;
  title: string;
  body: string;
  /** Stable key used to suppress repeated notifications. */
  dedupeKey: string;
  cooldownMs?: number;
  onClick?: () => void;
}

const DEFAULT_COOLDOWN_MS = 10 * 60_000;

/**
 * Native Windows notifications are opt-in per event type. Callers only pass
 * counts, agent names and status text; prompt or response content never
 * reaches this service.
 */
export class BackgroundNotificationService {
  private readonly lastShown = new Map<string, number>();

  constructor(
    private readonly db: DatabaseService,
    private readonly adapter: NotificationAdapter,
    private readonly now: () => number = Date.now,
  ) {}

  notify(input: BackgroundNotificationInput): boolean {
    const preferences = loadBackgroundSettings(this.db).notifications;
    if (!notificationEnabled(preferences, input.type)) {
      return false;
    }
    if (!this.adapter.isSupported()) {
      return false;
    }
    const timestamp = this.now();
    const cooldown = input.cooldownMs ?? DEFAULT_COOLDOWN_MS;
    const previous = this.lastShown.get(input.dedupeKey);
    if (previous !== undefined && timestamp - previous < cooldown) {
      return false;
    }
    this.lastShown.set(input.dedupeKey, timestamp);
    if (this.lastShown.size > 500) {
      const cutoff = timestamp - 24 * 60 * 60_000;
      for (const [key, shownAt] of this.lastShown) {
        if (shownAt < cutoff) this.lastShown.delete(key);
      }
    }
    try {
      this.adapter.show({
        title: input.title,
        body: input.body,
        onClick: input.onClick,
      });
      return true;
    } catch {
      this.lastShown.delete(input.dedupeKey);
      return false;
    }
  }

  clear(): void {
    this.lastShown.clear();
  }
}
