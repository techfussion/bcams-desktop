import React from 'react';
import { WifiOff } from 'lucide-react';
import { useSyncStore } from '@/stores/sync-store';

interface OfflineNoticeProps {
  message?: string;
  className?: string;
}

export function OfflineNotice({ message, className = '' }: OfflineNoticeProps) {
  const connection = useSyncStore((state) => state.connection);
  const isOffline = connection === 'offline' || (typeof navigator !== 'undefined' && !navigator.onLine);

  if (!isOffline) return null;

  return (
    <div
      role="alert"
      className={`bg-amber-500/10 border border-amber-500/20 text-amber-800 dark:text-amber-300 rounded-lg p-3 text-xs flex items-center gap-2.5 mb-4 animate-in fade-in duration-200 ${className}`}
    >
      <WifiOff className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
      <div>
        <p className="font-semibold text-amber-900 dark:text-amber-200">Offline Mode Active</p>
        <p className="text-[11px] opacity-90 mt-0.5">
          {message || 'This administrative screen requires an active connection to the central server. Live queries and changes are unavailable while offline.'}
        </p>
      </div>
    </div>
  );
}

