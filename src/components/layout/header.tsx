import React from 'react';

interface HeaderProps {
  title: string;
  subtitle?: string;
  breadcrumbs?: { label: string; path?: string }[];
  actions?: React.ReactNode;
}

export function Header({ title, subtitle, actions }: HeaderProps) {
  return (
    <header className="flex items-center justify-between h-14 px-6 border-b border-border bg-white flex-shrink-0">
      {/* Left: Title */}
      <div className="flex items-center gap-4">
        <div>
          <h1 className="text-page-title leading-tight">{title}</h1>
          {subtitle && <p className="text-helper text-muted-foreground">{subtitle}</p>}
        </div>
      </div>

      {/* Right: Actions */}
      <div className="flex items-center gap-4">
        {actions}
      </div>
    </header>
  );
}
