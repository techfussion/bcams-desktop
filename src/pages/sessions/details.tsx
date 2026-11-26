/**
 * Session Details Page
 */
import React, { useEffect, useState, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Header } from '@/components/layout/header';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { DataTable, type DataTableColumn } from '@/components/common/data-table';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  SessionStatusBadge,
  ClockIntegrityBadge,
} from '@/components/common/status-indicators';
import { PageSkeleton, EmptyState } from '@/components/common/empty-error-states';
import { api } from '@/api';
import { scannerService } from '@/services/scanner-service';
import { formatDate, formatTime, computeAttendancePercentage } from '@/lib/utils';
import { generateCSV, downloadCSV } from '@/domain';
import { useToast } from '@/hooks';
import type { Session, AttendanceEvent } from '@/types';
import { ArrowLeft, KeyRound, Download, MapPin } from 'lucide-react';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');

const SummaryCard: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex flex-col gap-2.5 rounded-[14px] border border-slate-200 bg-white p-[18px]">
    <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-600">{label}</p>
    {children}
  </div>
);

export function SessionDetailsPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [session, setSession] = useState<Session | null>(null);
  const [events, setEvents] = useState<AttendanceEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthorizing, setIsAuthorizing] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [exportIntegrity, setExportIntegrity] = useState<string>('all');
  const [isExporting, setIsExporting] = useState(false);

  const exportMatchingEvents = useMemo(() => {
    return events.filter(e => {
      if (exportIntegrity !== 'all' && e.clockIntegrity !== exportIntegrity) {
        return false;
      }
      return true;
    });
  }, [events, exportIntegrity]);

  useEffect(() => {
    if (!sessionId) return;
    Promise.all([
      api.getSession(sessionId),
      api.getAttendanceEvents(sessionId),
    ]).then(([s, e]) => {
      setSession(s);
      setEvents(e);
      setIsLoading(false);
    });
  }, [sessionId]);

  if (isLoading) return <PageSkeleton />;
  if (!session) return <EmptyState title="Session not found" description="This session does not exist." />;

  const attendancePercentage = computeAttendancePercentage(
    session.attendanceCount,
    session.enrolledCount
  );

  // FR-9.2: Lecturer Biometric Authorization
  const handleAuthorizeLecturer = async () => {
    setIsAuthorizing(true);
    try {
      const result = await scannerService.startCapture();
      if (result.type === 'success' || result.type === 'duplicate') {
        const updatedSession: Session = {
          ...session,
          state: 'authorized',
        };
        setSession(updatedSession);
        toast({
          title: 'Lecturer Verified',
          description: `Biometric authentication confirmed for ${session.lecturerName}. Session is now authorized to start.`,
          variant: 'success',
        });
      } else {
        toast({
          title: 'Authorization Failed',
          description: 'Biometric template did not match the assigned lecturer. Please re-scan.',
          variant: 'destructive',
        });
      }
    } catch {
      toast({
        title: 'Scanner Timeout',
        description: 'Biometric sensor timed out. Ensure USB cable is firmly connected.',
        variant: 'destructive',
      });
    } finally {
      setIsAuthorizing(false);
    }
  };

  const handleExecuteExport = () => {
    if (exportMatchingEvents.length === 0) {
      toast({
        title: 'No Records to Export',
        description: 'There are no attendance records matching the selected export criteria.',
        variant: 'destructive',
      });
      return;
    }

    setIsExporting(true);
    try {
      const csv = generateCSV(exportMatchingEvents, [
        { header: 'Session ID', accessor: () => session.id },
        { header: 'Academic Session', accessor: () => session.academicSession || '—' },
        { header: 'Semester', accessor: () => session.semester ? `Semester ${session.semester}` : 'Semester 1' },
        { header: 'Department', accessor: () => session.departmentName || 'Computer Science' },
        { header: 'Course Code', accessor: () => session.courseCode },
        { header: 'Course Title', accessor: () => session.courseTitle },
        { header: 'Venue', accessor: () => session.venue || 'Allocated Venue' },
        { header: 'Session Date', accessor: () => session.createdAt.split('T')[0] },
        { header: 'Session Time', accessor: () => formatTime(session.actualStart || session.scheduledStart || session.createdAt) },
        { header: 'Authorizing Lecturer', accessor: () => session.lecturerName },
        { header: 'Student Name', accessor: e => e.studentName },
        { header: 'Matric Number', accessor: e => e.matricNumber },
        { header: 'Time Captured', accessor: e => formatTime(e.timestamp) },
        { header: 'Clock Integrity', accessor: e => (e.clockIntegrity || 'VERIFIED').toUpperCase() },
      ]);
      const dateStr = session.createdAt.split('T')[0];
      const cleanCode = session.courseCode.replace(/[\s/]/g, '_');
      downloadCSV(csv, `BCAMS_Session_${cleanCode}_Attendance_${dateStr}`);
      toast({
        title: 'Attendance Exported',
        description: `Exported ${exportMatchingEvents.length} attendance records for ${session.courseCode}.`,
        variant: 'success',
      });
      setIsExportOpen(false);
    } catch {
      toast({
        title: 'Export Failed',
        description: 'Failed to generate session attendance export.',
        variant: 'destructive',
      });
    } finally {
      setIsExporting(false);
    }
  };

  const eventColumns: DataTableColumn<AttendanceEvent>[] = [
    {
      key: 'student',
      header: 'Student',
      sortable: true,
      sortFn: (a, b) => a.studentName.localeCompare(b.studentName),
      render: (e) => (
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-700">
            {initials(e.studentName)}
          </span>
          <div>
            <p className="text-sm font-semibold text-slate-900">{e.studentName}</p>
            <p className="font-mono text-xs text-slate-500">{e.matricNumber}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'time',
      header: 'Time Captured',
      sortable: true,
      sortFn: (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
      render: (e) => (
        <span className="font-mono text-[13px] text-slate-900">{formatTime(e.timestamp)}</span>
      ),
    },
    {
      key: 'clockIntegrity',
      header: 'Clock Check',
      // The wrapper keeps the status pill sized to its text instead of stretching across the cell.
      render: (e) => (
        <div className="flex justify-start">
          <div className="w-fit">
            <ClockIntegrityBadge status={e.clockIntegrity} />
          </div>
        </div>
      ),
    },
  ];

  return (
    <div className="flex min-h-full flex-col">
      <Header
        title={`${session.courseCode} — Class Session`}
        subtitle={`${session.courseTitle} (${session.enrolledCount} enrolled)`}
        actions={
          <div className="flex items-center gap-2.5">
            <Button
              variant="outline"
              onClick={() => setIsExportOpen(true)}
              className="h-11 gap-2 rounded-[10px] border-slate-300 text-[13px] font-semibold text-slate-700"
              title="Export individual session attendance records"
            >
              <Download className="h-4 w-4" />
              Export attendance
            </Button>

            {/* Draft: Requires Lecturer Biometric Match (FR-9.2) */}
            {session.state === 'draft' && (
              <Button
                onClick={handleAuthorizeLecturer}
                disabled={isAuthorizing}
                className="h-11 gap-2 rounded-[10px] bg-primary text-sm font-semibold text-white hover:bg-primary-600"
              >
                <KeyRound className="h-4 w-4" />
                {isAuthorizing ? 'Scanning lecturer fingerprint…' : 'Authorize via biometrics'}
              </Button>
            )}

            {session.state === 'active' && (
              <Badge variant="outline" className="border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs text-emerald-800">
                Session active and in progress
              </Badge>
            )}

            {session.state === 'closed' && (
              <Badge variant="outline" className="border-border bg-muted px-2.5 py-1 text-xs text-muted-foreground">
                Session completed and locked
              </Badge>
            )}
          </div>
        }
      />

      <div className="flex-1 space-y-5 p-6">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => navigate('/sessions')}
          className="-ml-2 gap-1.5 text-[13px] font-medium text-slate-600"
        >
          <ArrowLeft className="h-4 w-4" /> Back to sessions
        </Button>

        {/* Session overview — information parity with Sessions ledger */}
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <SummaryCard label="Session status">
            <div className="flex">
              <SessionStatusBadge state={session.state} />
            </div>
            <div className="space-y-0.5 border-t border-slate-100 pt-2.5 text-[13px] text-slate-600">
              <p>
                <span className="font-semibold text-slate-900">{session.academicSession || '—'}</span>
                {' · '}Semester {session.semester || 1}
              </p>
              <p className="truncate" title={session.departmentName || 'Computer Science'}>
                {session.departmentName || 'Computer Science'}
              </p>
            </div>
          </SummaryCard>

          <SummaryCard label="Attendance recorded">
            <div className="flex items-baseline gap-2">
              <span className="text-[28px] font-bold tracking-tight text-slate-900">{session.attendanceCount}</span>
              <span className="text-[13px] text-slate-600">of {session.enrolledCount} enrolled</span>
              <span className="ml-auto text-xs font-semibold text-emerald-900">{attendancePercentage}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full rounded-full bg-primary transition-all duration-300"
                style={{ width: `${Math.min(attendancePercentage, 100)}%` }}
              />
            </div>
          </SummaryCard>

          <SummaryCard label="Venue and time">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <MapPin className="h-4 w-4 shrink-0 text-primary" />
              <span className="truncate">{session.venue || 'Allocated Hall'}</span>
            </div>
            <div className="space-y-0.5 border-t border-slate-100 pt-2.5 font-mono text-[13px] text-slate-600">
              <p>
                {formatTime(session.actualStart || session.scheduledStart || session.createdAt)}
                {session.actualEnd && ` – ${formatTime(session.actualEnd)}`}
              </p>
              <p>{formatDate(session.createdAt)}</p>
            </div>
          </SummaryCard>

          <SummaryCard label="Lecturer and capturer">
            <div>
              <p className="truncate text-sm font-semibold text-slate-900" title={session.lecturerName}>
                {session.lecturerName}
              </p>
              {session.substituteLecturerName && (
                <p className="text-xs font-medium text-amber-800">Substitute: {session.substituteLecturerName}</p>
              )}
            </div>
            <p className="border-t border-slate-100 pt-2.5 text-[13px] text-slate-600">
              Capturer:{' '}
              <span className="font-semibold text-slate-900">{session.createdByName || 'Student Capturer'}</span>
            </p>
          </SummaryCard>
        </div>

        {/* Attendance records */}
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-5 py-4">
            <h2 className="text-[15px] font-semibold text-slate-900">Verified student attendance</h2>
            <p className="mt-0.5 text-[13px] text-slate-600">
              {events.length} biometric scan{events.length === 1 ? '' : 's'} recorded for this session
            </p>
          </div>
          <div className="p-4">
            <DataTable
              columns={eventColumns}
              data={events}
              searchPlaceholder="Search name or matric number"
              searchFn={(e, q) =>
                e.studentName.toLowerCase().includes(q) ||
                e.matricNumber.toLowerCase().includes(q)
              }
              getRowId={(e) => e.id}
              emptyTitle="No attendance records"
              emptyDescription="No students have been scanned for this session yet."
            />
          </div>
        </div>
      </div>

      {/* Configurable session attendance export dialog */}
      <Dialog open={isExportOpen} onOpenChange={setIsExportOpen}>
        <DialogContent className="rounded-2xl p-7 sm:max-w-[460px]">
          <DialogHeader className="space-y-1">
            <DialogTitle className="text-xl font-semibold tracking-tight text-slate-900">
              Export attendance
            </DialogTitle>
            <DialogDescription className="text-[13px] text-slate-600">
              {session.courseCode} · {session.courseTitle}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-1">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-xl bg-slate-50 px-4 py-3.5 text-[13px]">
              <dt className="text-slate-600">Venue and date</dt>
              <dd className="text-right font-semibold text-slate-900">
                {session.venue || 'Allocated Hall'} · {formatDate(session.createdAt)}
              </dd>
              <dt className="text-slate-600">Academic session</dt>
              <dd className="text-right font-semibold text-slate-900">
                {session.academicSession || '—'} · Sem {session.semester || 1}
              </dd>
              <dt className="text-slate-600">Lecturer</dt>
              <dd className="text-right font-semibold text-slate-900">{session.lecturerName}</dd>
            </dl>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Include records with clock check</label>
              <Select value={exportIntegrity} onValueChange={setExportIntegrity}>
                <SelectTrigger className="h-11 rounded-[10px] text-sm">
                  <SelectValue placeholder="All records" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All records</SelectItem>
                  <SelectItem value="verified">Verified only</SelectItem>
                  <SelectItem value="tampered">Tamper flagged</SelectItem>
                  <SelectItem value="suspicious">Suspicious</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="rounded-[10px] border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-[13px] text-emerald-900">
              {events.length === 0 ? (
                <p className="font-medium text-amber-800">
                  No student attendance records captured for this session yet.
                </p>
              ) : (
                <p>
                  <strong>{exportMatchingEvents.length}</strong> of <strong>{events.length}</strong> attendance
                  record(s) will be exported.
                </p>
              )}
            </div>
          </div>

          <DialogFooter className="flex w-full gap-2.5 pt-1 sm:justify-between">
            <Button
              variant="outline"
              onClick={() => setIsExportOpen(false)}
              className="h-11 flex-1 rounded-[10px] border-slate-300 text-[13px] font-semibold text-slate-700"
            >
              Cancel
            </Button>
            <Button
              disabled={isExporting || exportMatchingEvents.length === 0}
              onClick={handleExecuteExport}
              className="h-11 flex-[1.4] gap-2 rounded-[10px] bg-primary text-[13px] font-semibold text-white hover:bg-primary-600"
            >
              <Download className="h-4 w-4" />
              {isExporting ? 'Exporting…' : 'Download CSV'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}