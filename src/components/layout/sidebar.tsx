/**
 * BCAMS Application Sidebar
 *
 * Role-aware navigation. Only shows items the current user's role can access.
 * Items are organised into collapsible groups; groups with no visible items are hidden.
 */
import React from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuthStore } from '@/stores/auth-store';
import { cn } from '@/lib/utils';
import {
  LayoutDashboard, CalendarCheck, Fingerprint, Users, GraduationCap,
  Building2, BookOpen, ShieldCheck, BarChart3, ShieldAlert, Activity,
  Laptop, UserCheck, KeyRound,
  DoorOpen, LogOut, ChevronLeft, ChevronRight, ChevronDown,
} from 'lucide-react';
import type { User } from '@/types';
import {
  isSuperAdmin, isHOD, isLecturer, isSessionCapturer,
  canManageStudents, canManageBiometrics,
  canViewReports,
} from '@/lib/permissions';

type NavGroup =
  | 'Overview'
  | 'Attendance'
  | 'People'
  | 'Academics'
  | 'Operations'
  | 'Administration';

const GROUP_ORDER: NavGroup[] = [
  'Overview',
  'Attendance',
  'People',
  'Academics',
  'Operations',
  'Administration',
];

interface SidebarItem {
  label: string | ((user: User | null) => string);
  path: string;
  icon: React.ReactNode;
  group: NavGroup;
  visible: (user: User | null) => boolean;
}

const sidebarItems: SidebarItem[] = [
  // Dashboard (Administrative roles only - Capturers do not get general dashboard)
  {
    label: 'Dashboard',
    path: '/',
    icon: <LayoutDashboard className="h-[18px] w-[18px]" />,
    group: 'Overview',
    visible: user => (isSuperAdmin(user) || isHOD(user) || isLecturer(user)) && !isSessionCapturer(user),
  },

  // Session Capture Workspace (Student Session Capturer exclusive operational workspace)
  {
    label: 'Session Capture',
    path: '/attendance/capture',
    icon: <Fingerprint className="h-[18px] w-[18px]" />,
    group: 'Overview',
    visible: user => isSessionCapturer(user),
  },

  // Class Sessions (Administrative oversight)
  {
    label: user => (isLecturer(user) ? 'My Sessions' : 'Sessions'),
    path: '/sessions',
    icon: <CalendarCheck className="h-[18px] w-[18px]" />,
    group: 'Attendance',
    visible: user => (isSuperAdmin(user) || isHOD(user) || isLecturer(user)) && !isSessionCapturer(user),
  },

  // Gate Attendance Ledger (Super Admin ONLY)
  {
    label: 'Gate Attendance',
    path: '/gate/records',
    icon: <DoorOpen className="h-[18px] w-[18px]" />,
    group: 'Attendance',
    visible: user => isSuperAdmin(user) && !isSessionCapturer(user),
  },

  // Reports & Clearance Rosters
  {
    label: 'Reports',
    path: '/reports',
    icon: <BarChart3 className="h-[18px] w-[18px]" />,
    group: 'Attendance',
    visible: user => canViewReports(user) && !isSessionCapturer(user),
  },

  // Flagged-Event Review Queue (Super Admin, HOD)
  {
    label: 'Review Queue',
    path: '/review-queue',
    icon: <ShieldAlert className="h-[18px] w-[18px]" />,
    group: 'Attendance',
    visible: user => (isSuperAdmin(user) || isHOD(user)) && !isSessionCapturer(user),
  },

  // Student Registry
  {
    label: 'Students',
    path: '/people/students',
    icon: <GraduationCap className="h-[18px] w-[18px]" />,
    group: 'People',
    visible: user => canManageStudents(user) && !isSessionCapturer(user),
  },

  // Lecturers
  {
    label: 'Lecturers',
    path: '/people/lecturers',
    icon: <Users className="h-[18px] w-[18px]" />,
    group: 'People',
    visible: user => (isSuperAdmin(user) || isHOD(user)) && !isSessionCapturer(user),
  },

  // Staff Management (Super Admin & HOD department-scoped)
  {
    label: 'Staff Registry',
    path: '/people/staff',
    icon: <Users className="h-[18px] w-[18px]" />,
    group: 'People',
    visible: user => (isSuperAdmin(user) || isHOD(user)) && !isSessionCapturer(user),
  },

  // Biometric Enrollment (Super Admin & HOD)
  {
    label: 'Biometric Enrollment',
    path: '/enrollment',
    icon: <Fingerprint className="h-[18px] w-[18px]" />,
    group: 'People',
    visible: user => canManageBiometrics(user) && !isSessionCapturer(user),
  },

  // Academia (Super Admin ONLY — Consolidates Departments, HODs, Policies, Capturers, Sessions & Progression)
  {
    label: 'Academia',
    path: '/academic/academia',
    icon: <Building2 className="h-[18px] w-[18px]" />,
    group: 'Academics',
    visible: user => isSuperAdmin(user) && !isSessionCapturer(user),
  },

  // Courses / Curriculum
  {
    label: user => (isLecturer(user) ? 'My Courses' : 'Courses'),
    path: '/academic/courses',
    icon: <BookOpen className="h-[18px] w-[18px]" />,
    group: 'Academics',
    visible: user => (isSuperAdmin(user) || isHOD(user) || isLecturer(user)) && !isSessionCapturer(user),
  },

  // Fleet Sync Health & Anomaly Monitoring (Super Admin ONLY — Batch 6 B2)
  {
    label: 'Sync Health',
    path: '/sync-health',
    icon: <Activity className="h-[18px] w-[18px]" />,
    group: 'Operations',
    visible: user => isSuperAdmin(user) && !isSessionCapturer(user),
  },

  // Device Fleet Console (Super Admin ONLY)
  {
    label: 'Devices',
    path: '/admin/devices',
    icon: <Laptop className="h-[18px] w-[18px]" />,
    group: 'Operations',
    visible: user => isSuperAdmin(user) && !isSessionCapturer(user),
  },

  // User Account Management (Super Admin ONLY)
  {
    label: 'Accounts',
    path: '/admin/accounts',
    icon: <UserCheck className="h-[18px] w-[18px]" />,
    group: 'Administration',
    visible: user => isSuperAdmin(user) && !isSessionCapturer(user),
  },

  // Access Codes (Super Admin & HOD)
  {
    label: 'Access Codes',
    path: '/access-codes',
    icon: <KeyRound className="h-[18px] w-[18px]" />,
    group: 'Administration',
    visible: user => (isSuperAdmin(user) || isHOD(user)) && !isSessionCapturer(user),
  },

  // Cryptographic Audit Log Viewer (Super Admin ONLY)
  {
    label: 'Audit Log',
    path: '/admin/audit',
    icon: <ShieldCheck className="h-[18px] w-[18px]" />,
    group: 'Administration',
    visible: user => isSuperAdmin(user) && !isSessionCapturer(user),
  },
];

export function Sidebar() {
  const { user, logout } = useAuthStore();
  const location = useLocation();
  const [collapsed, setCollapsed] = React.useState(false);
  const [openGroups, setOpenGroups] = React.useState<Record<NavGroup, boolean>>({
    Overview: true,
    Attendance: true,
    People: true,
    Academics: true,
    Operations: true,
    Administration: true,
  });

  const visibleItems = sidebarItems.filter(item => item.visible(user));

  const isItemActive = (path: string) =>
    location.pathname === path || (path !== '/' && location.pathname.startsWith(path));

  const groups = GROUP_ORDER
    .map(name => ({ name, items: visibleItems.filter(item => item.group === name) }))
    .filter(group => group.items.length > 0);

  const activeGroup = groups.find(group => group.items.some(item => isItemActive(item.path)))?.name;

  // Make sure the group holding the current page is open
  React.useEffect(() => {
    if (activeGroup) {
      setOpenGroups(prev => (prev[activeGroup] ? prev : { ...prev, [activeGroup]: true }));
    }
  }, [activeGroup]);

  const toggleGroup = (name: NavGroup) =>
    setOpenGroups(prev => ({ ...prev, [name]: !prev[name] }));

  if (isSessionCapturer(user)) {
    return null;
  }

  return (
    <aside
      className={cn(
        'flex flex-col h-full bg-white border-r border-border transition-all duration-200',
        collapsed ? 'w-[60px]' : 'w-[240px]'
      )}
    >
      {/* Logo */}
      <div className="flex items-center h-14 px-4 border-b border-border flex-shrink-0">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <div className="flex-shrink-0 w-8 h-8 rounded-lg bg-white border border-border flex items-center justify-center p-0.5 overflow-hidden shadow-xs">
            <img
              src="/brand/famsas-logo-color.png"
              alt="FAMSAS Crest"
              className="w-full h-full object-contain"
            />
          </div>
          {!collapsed && (
            <div className="flex flex-col min-w-0">
              <span className="text-sm font-semibold tracking-tight text-foreground">BCAMS</span>
              <span className="text-[10px] text-muted-foreground leading-tight">Desktop</span>
            </div>
          )}
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto py-2 px-2">
        {groups.map((group, index) => {
          // Overview has no heading and is always visible; other groups fold when the sidebar is expanded
          const hasHeading = group.name !== 'Overview' && !collapsed;
          const isOpen = collapsed || group.name === 'Overview' || openGroups[group.name];
          const listId = `nav-group-${group.name}`;

          return (
            <div
              key={group.name}
              className={cn(
                index > 0 && (collapsed ? 'mt-2 pt-2 border-t border-border' : 'mt-3')
              )}
            >
              {hasHeading && (
                <button
                  type="button"
                  onClick={() => toggleGroup(group.name)}
                  aria-expanded={isOpen}
                  aria-controls={listId}
                  className={cn(
                    'flex h-8 w-full items-center justify-between rounded-md px-3 text-[11px] font-bold uppercase tracking-wider transition-colors hover:text-foreground',
                    group.name === activeGroup ? 'text-primary-700' : 'text-muted-foreground'
                  )}
                >
                  <span>{group.name}</span>
                  {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                </button>
              )}

              {isOpen && (
                <ul id={listId} className="space-y-0.5">
                  {group.items.map(item => {
                    const label = typeof item.label === 'function' ? item.label(user) : item.label;
                    const isActive = isItemActive(item.path);
                    return (
                      <li key={item.path}>
                        <NavLink
                          to={item.path}
                          className={cn(
                            'flex items-center gap-3 rounded-md px-3 py-2 text-nav transition-colors',
                            isActive
                              ? 'bg-primary-50 text-primary-700 font-medium'
                              : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                            collapsed && 'justify-center px-2'
                          )}
                          title={collapsed ? label : undefined}
                        >
                          <span className={cn(isActive && 'text-primary')}>{item.icon}</span>
                          {!collapsed && <span>{label}</span>}
                        </NavLink>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </nav>

      {/* Collapse toggle */}
      <div className="border-t border-border px-2 py-2">
        <button
          onClick={() => setCollapsed(!collapsed)}
          className="flex items-center justify-center w-full rounded-md px-3 py-2 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          {!collapsed && <span className="ml-3 text-nav">Collapse</span>}
        </button>
      </div>

      {/* User section */}
      {user && (
        <div className={cn('border-t border-border px-3 py-3', collapsed && 'px-2')}>
          {!collapsed ? (
            <div className="flex items-center gap-3">
              <div className="flex-shrink-0 w-8 h-8 rounded-full bg-primary-100 flex items-center justify-center text-xs font-medium text-primary-700">
                {user.fullName.split(' ').map(n => n[0]).join('').slice(0, 2)}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate">{user.fullName}</p>
                <p className="text-[11px] text-muted-foreground">
                  {user.captureCapability === 'session_capture'
                    ? 'Student • Session Capturer'
                    : user.role.replace('_', ' ').replace(/\b\w/g, l => l.toUpperCase())}
                </p>
              </div>
              <button
                onClick={() => logout()}
                className="text-muted-foreground hover:text-destructive transition-colors"
                title="Sign out"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1">
              <div className="w-8 h-8 rounded-full bg-primary-100 flex items-center justify-center text-xs font-medium text-primary-700">
                {user.fullName.split(' ').map(n => n[0]).join('').slice(0, 2)}
              </div>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}