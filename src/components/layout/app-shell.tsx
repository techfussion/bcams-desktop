/**
 * BCAMS Application Shell
 * 
 * Main layout with sidebar + header + scrollable content area.
 * Includes global providers: Toaster, CommandPalette, SyncCenterModal.
 */
import React from 'react';
import { Outlet } from 'react-router-dom';
import { Sidebar } from './sidebar';
import { SyncCenterModal } from '@/components/common/sync-modal';
import { Toaster } from '@/components/common/toaster';
import { CommandPalette } from '@/components/common/command-palette';
import { ErrorBoundary } from '@/components/common/error-boundary';
import { useAuthStore } from '@/stores/auth-store';
import { isSessionCapturer } from '@/lib/permissions';
import famsasWallpaperTile from '@/assets/brand/famsas-wallpaper-tile.png';

export const FAMSAS_WALLPAPER_SIZE = '280px';
export const FAMSAS_WALLPAPER_OPACITY = 0.07;

export function AppShell() {
  const user = useAuthStore((s) => s.user);
  const hideSidebar = isSessionCapturer(user);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-background">
      {/* Sidebar (omitted for Session Capturer full-bleed capture layout) */}
      {!hideSidebar && <Sidebar />}
      
      {/* Main content area */}
      <main
        className="flex-1 flex flex-col overflow-hidden relative famsas-app-wallpaper"
        style={{
          '--famsas-wallpaper-img': `url("${famsasWallpaperTile}")`,
          '--famsas-wallpaper-size': FAMSAS_WALLPAPER_SIZE,
          '--famsas-wallpaper-opacity': FAMSAS_WALLPAPER_OPACITY,
        } as React.CSSProperties}
      >
        {/* Page content (each page provides its own Header + content) */}
        <div className="flex-1 overflow-y-auto relative z-10">
          <ErrorBoundary>
            <Outlet />
          </ErrorBoundary>
        </div>
      </main>

      {/* Global overlays */}
      <SyncCenterModal />
      <Toaster />
      <CommandPalette />
    </div>
  );
}
