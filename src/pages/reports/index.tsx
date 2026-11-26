/**
 * Reports & Clearance Analytics Page (Batch 6 A4, E1, E2, E3, E4)
 */
import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { Header } from '@/components/layout/header';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { DataTable, type DataTableColumn } from '@/components/common/data-table';
import { CompactMetric } from '@/components/common/compact-metric';
import { PageSkeleton } from '@/components/common/empty-error-states';
import { api } from '@/api';
import { useAuthStore } from '@/stores/auth-store';
import { useAcademicSessionStore } from '@/stores/academic-session-store';
import { useToast } from '@/hooks';
import { generateCSV, downloadCSV, printTable } from '@/domain';
import { isSuperAdmin, isHOD, isLecturer } from '@/lib/permissions';
import { getScopedAvailableLevels } from '@/lib/department-levels';
import type { CourseOffering, Department } from '@/types';
import { HodSignatureModal } from './hod-signature-modal';
import { ClearancePassesDialog } from './clearance-passes-dialog';
import {
  Download, Printer, Building2, BookOpen, Search, Layers,
  PenTool, FileCheck,
} from 'lucide-react';

export interface StudentEligibilityReport {
  rowKey: string;
  studentId: string;
  matricNumber: string;
  fullName: string;
  programme: string;
  level: number;
  courseOfferingId: string;
  courseCode: string;
  courseTitle: string;
  academicSession: string;
  semester: string;
  sessionsAttended: number;
  totalSessions: number;
  attendanceRate: number;
  unroundedRate: number;
  threshold: number;
  status: 'qualified' | 'not_qualified' | 'no_session_recorded';
}

function flattenStudentAttendanceItems(items: any[], fallbackThreshold: number): StudentEligibilityReport[] {
  const rows: StudentEligibilityReport[] = [];
  for (const stu of items || []) {
    const stuName =
      stu.studentName ||
      [stu.firstName, stu.lastName].filter(Boolean).join(' ') ||
      stu.matricNumber;
    const programme = stu.programme || stu.homeDepartment?.name || '—';
    const level = stu.level || 100;
    for (const c of stu.courses || []) {
      const totalSessions = Number(c.totalSessions ?? 0);
      const noSessionsRecorded = Boolean(c.noSessionsRecorded) || totalSessions === 0 || c.qualificationStatus === 'NO_SESSION_RECORDED';
      const status: StudentEligibilityReport['status'] = noSessionsRecorded
        ? 'no_session_recorded'
        : c.meetsThreshold
          ? 'qualified'
          : 'not_qualified';
      rows.push({
        rowKey: `${stu.studentId}::${c.courseOfferingId}`,
        studentId: stu.studentId,
        matricNumber: stu.matricNumber,
        fullName: stuName,
        programme,
        level,
        courseOfferingId: c.courseOfferingId,
        courseCode: c.courseCode || '',
        courseTitle: c.courseTitle || '',
        academicSession: c.academicSession || '',
        semester: String(c.semester ?? ''),
        sessionsAttended: Number(c.attendedSessions ?? 0),
        totalSessions,
        attendanceRate: Number(c.attendancePercentage ?? 0),
        unroundedRate: Number(c.attendancePercentage ?? 0),
        threshold: Number(c.policyThreshold ?? fallbackThreshold),
        status,
      });
    }
  }
  return rows;
}

async function fetchAllStudentAttendancePages(params: {
  academicSession?: string;
  departmentId?: string;
  semester?: string;
  courseOfferingId?: string;
  level?: number;
}) {
  const allItems: any[] = [];
  let page = 1;
  let totalPages = 1;
  let policyThreshold = 75;

  do {
    const res = await api.getStudentAttendance({
      academicSession: params.academicSession,
      departmentId: params.departmentId,
      semester: params.semester,
      courseOfferingId: params.courseOfferingId,
      level: params.level,
      page,
      limit: 100,
    });
    if (typeof res?.policyThreshold === 'number') {
      policyThreshold = res.policyThreshold;
    }
    if (Array.isArray(res?.items)) {
      allItems.push(...res.items);
    }
    totalPages = Number(res?.totalPages ?? 1);
    page++;
  } while (page <= totalPages && page <= 25);

  return {
    policyThreshold,
    rows: flattenStudentAttendanceItems(allItems, policyThreshold),
  };
}

export function ReportsPage() {
  const { user } = useAuthStore();
  const { toast } = useToast();

  const [departments, setDepartments] = useState<Department[]>([]);
  const [allOfferings, setAllOfferings] = useState<CourseOffering[]>([]);
  const [reportRows, setReportRows] = useState<StudentEligibilityReport[]>([]);
  const [policyThreshold, setPolicyThreshold] = useState<number>(75);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [isFetchingReport, setIsFetchingReport] = useState(false);

  const { sessions: academicSessionsList, fetchSessions } = useAcademicSessionStore();

  // Filters: default to All Sessions & All Courses cleanly (E2)
  const [academicSessionFilter, setAcademicSessionFilter] = useState<string>('all');
  const [selectedDept, setSelectedDept] = useState<string>(
    user?.role === 'hod' ? (user.departmentId || 'all') : 'all',
  );
  const [selectedSemester, setSelectedSemester] = useState<string>('all');
  const [selectedOffering, setSelectedOffering] = useState<string>('all');
  const [levelFilter, setLevelFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'qualified' | 'not_qualified' | 'no_session_recorded'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Configurable Export / Print Modal State
  const [isConfigModalOpen, setIsConfigModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'csv' | 'print'>('csv');
  const [modalSession, setModalSession] = useState<string>('all');
  const [modalDept, setModalDept] = useState<string>('all');
  const [modalSemester, setModalSemester] = useState<string>('all');
  const [modalOffering, setModalOffering] = useState<string>('all');
  const [modalLevel, setModalLevel] = useState<string>('all');
  const [modalStatus, setModalStatus] = useState<string>('all');
  const [modalRows, setModalRows] = useState<StudentEligibilityReport[]>([]);
  const [modalThreshold, setModalThreshold] = useState<number>(75);

  // Clearance Passes & HOD Signature Modals
  const [isHodSigModalOpen, setIsHodSigModalOpen] = useState(false);
  const [isClearanceModalOpen, setIsClearanceModalOpen] = useState(false);

  const isAdmin = isSuperAdmin(user);
  const isHodUser = isHOD(user);
  const isLecturerUser = isLecturer(user);

  useEffect(() => {
    fetchSessions();
  }, [fetchSessions]);

  // Load filter metadata and initial report once per user context
  useEffect(() => {
    let isMounted = true;
    async function loadInitial() {
      setIsInitialLoading(true);
      try {
        const scopeDeptId = isHodUser ? user?.departmentId : undefined;
        const lecturerId = isLecturerUser ? (user?.staffPersonId || user?.staffId || user?.id) : undefined;
        const [deptsData, offsData, initialReport] = await Promise.all([
          api.getDepartments().catch(() => []),
          api.getCourseOfferings(scopeDeptId, lecturerId).catch(() => []),
          fetchAllStudentAttendancePages({}),
        ]);
        if (!isMounted) return;
        setDepartments(deptsData || []);
        setAllOfferings(offsData || []);
        setPolicyThreshold(initialReport.policyThreshold);
        setReportRows(initialReport.rows);
      } catch (err) {
        console.error('Failed to load report filters:', err);
        toast.error('Failed to load report configuration');
      } finally {
        if (isMounted) setIsInitialLoading(false);
      }
    }
    loadInitial();
    return () => { isMounted = false; };
  }, [user, isAdmin, isHodUser, isLecturerUser]);

  // Offerings filtered by department, academic session, and semester
  const availableOfferings = useMemo(() => {
    return allOfferings.filter((o) => {
      if (academicSessionFilter !== 'all' && o.academicSession && o.academicSession !== academicSessionFilter) {
        return false;
      }
      if (selectedDept !== 'all' && o.departmentId !== selectedDept) {
        return false;
      }
      if (selectedSemester !== 'all' && o.semester && String(o.semester) !== selectedSemester) {
        return false;
      }
      return true;
    });
  }, [allOfferings, academicSessionFilter, selectedDept, selectedSemester]);

  // Reset selectedOffering only when the user picked a specific offering that no longer belongs to current filters
  useEffect(() => {
    if (selectedOffering !== 'all' && !availableOfferings.some((o) => o.id === selectedOffering)) {
      setSelectedOffering('all');
    }
  }, [availableOfferings, selectedOffering]);

  const currentOffering = useMemo(() => {
    if (selectedOffering === 'all') return null;
    return availableOfferings.find((o) => o.id === selectedOffering) || null;
  }, [availableOfferings, selectedOffering]);

  // Load student attendance report exclusively from GET /reports/student-attendance (A4)
  const loadReport = useCallback(async () => {
    setIsFetchingReport(true);
    try {
      const { policyThreshold: serverThreshold, rows } = await fetchAllStudentAttendancePages({
        academicSession: academicSessionFilter !== 'all' ? academicSessionFilter : undefined,
        departmentId: isAdmin && selectedDept !== 'all' ? selectedDept : undefined,
        semester: selectedSemester !== 'all' ? selectedSemester : undefined,
        courseOfferingId: selectedOffering !== 'all' ? selectedOffering : undefined,
        level: levelFilter !== 'all' ? Number(levelFilter) : undefined,
      });
      setPolicyThreshold(serverThreshold);
      setReportRows(rows);
    } catch (err) {
      console.error('Failed to load student attendance report:', err);
      toast.error('Failed to load student attendance report');
      setReportRows([]);
    } finally {
      setIsFetchingReport(false);
    }
  }, [academicSessionFilter, selectedDept, selectedSemester, selectedOffering, levelFilter, isAdmin]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const scopedDeptForMain = isHodUser ? user?.departmentId : selectedDept;
  const availableLevels = useMemo(
    () => getScopedAvailableLevels(departments, scopedDeptForMain),
    [departments, scopedDeptForMain],
  );

  const scopedDeptForModal = isHodUser ? user?.departmentId : modalDept;
  const modalAvailableLevels = useMemo(
    () => getScopedAvailableLevels(departments, scopedDeptForModal),
    [departments, scopedDeptForModal],
  );

  useEffect(() => {
    if (levelFilter !== 'all' && availableLevels.length > 0 && !availableLevels.includes(Number(levelFilter))) {
      setLevelFilter('all');
    }
  }, [availableLevels, levelFilter]);

  useEffect(() => {
    if (modalLevel !== 'all' && modalAvailableLevels.length > 0 && !modalAvailableLevels.includes(Number(modalLevel))) {
      setModalLevel('all');
    }
  }, [modalAvailableLevels, modalLevel]);

  const requiredThreshold = useMemo(() => {
    if (currentOffering && reportRows.length > 0) {
      return reportRows[0].threshold;
    }
    return policyThreshold;
  }, [currentOffering, reportRows, policyThreshold]);

  const filteredReports = useMemo(() => {
    return reportRows.filter((r) => {
      if (academicSessionFilter !== 'all' && r.academicSession && r.academicSession !== academicSessionFilter) {
        return false;
      }
      if (selectedSemester !== 'all' && r.semester && r.semester !== selectedSemester) {
        return false;
      }
      if (selectedOffering !== 'all' && r.courseOfferingId !== selectedOffering) {
        return false;
      }
      if (levelFilter !== 'all' && String(r.level) !== levelFilter) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchName = r.fullName.toLowerCase().includes(q);
        const matchMatric = r.matricNumber.toLowerCase().includes(q);
        const matchProg = r.programme.toLowerCase().includes(q);
        const matchCourse = r.courseCode.toLowerCase().includes(q) || r.courseTitle.toLowerCase().includes(q);
        if (!matchName && !matchMatric && !matchProg && !matchCourse) return false;
      }
      return true;
    });
  }, [reportRows, academicSessionFilter, selectedSemester, selectedOffering, levelFilter, statusFilter, searchQuery]);

  const avgAttendance = useMemo(() => {
    const withSessions = filteredReports.filter((r) => r.totalSessions > 0);
    if (withSessions.length === 0) return 0;
    const sum = withSessions.reduce((acc, r) => acc + r.attendanceRate, 0);
    return Math.round(sum / withSessions.length);
  }, [filteredReports]);

  // Modal setup
  const handleOpenConfigModal = (mode: 'csv' | 'print') => {
    setModalMode(mode);
    setModalSession(academicSessionFilter);
    setModalDept(selectedDept);
    setModalSemester(selectedSemester);
    setModalOffering(selectedOffering);
    setModalLevel(levelFilter);
    setModalStatus(statusFilter);
    setModalThreshold(requiredThreshold);
    setModalRows(reportRows);
    setIsConfigModalOpen(true);
  };

  const modalOfferings = useMemo(() => {
    return allOfferings.filter((o) => {
      if (modalSession !== 'all' && o.academicSession && o.academicSession !== modalSession) return false;
      if (modalDept !== 'all' && o.departmentId !== modalDept) return false;
      if (modalSemester !== 'all' && o.semester && String(o.semester) !== modalSemester) return false;
      return true;
    });
  }, [allOfferings, modalSession, modalDept, modalSemester]);

  const modalActiveOffering = useMemo(() => {
    if (modalOffering === 'all') return null;
    return modalOfferings.find((o) => o.id === modalOffering) || null;
  }, [modalOfferings, modalOffering]);

  useEffect(() => {
    if (!isConfigModalOpen) return;
    let isCurrent = true;
    fetchAllStudentAttendancePages({
      academicSession: modalSession !== 'all' ? modalSession : undefined,
      departmentId: isAdmin && modalDept !== 'all' ? modalDept : undefined,
      semester: modalSemester !== 'all' ? modalSemester : undefined,
      courseOfferingId: modalOffering !== 'all' ? modalOffering : undefined,
      level: modalLevel !== 'all' ? Number(modalLevel) : undefined,
    })
      .then(({ policyThreshold: t, rows }) => {
        if (!isCurrent) return;
        setModalThreshold(rows[0]?.threshold ?? t);
        setModalRows(rows);
      })
      .catch(() => {
        if (isCurrent) setModalRows([]);
      });
    return () => { isCurrent = false; };
  }, [isConfigModalOpen, modalSession, modalDept, modalSemester, modalOffering, modalLevel, isAdmin]);

  const modalExportData = useMemo(() => {
    return modalRows.filter((r) => {
      if (modalSession !== 'all' && r.academicSession && r.academicSession !== modalSession) return false;
      if (modalSemester !== 'all' && r.semester && r.semester !== modalSemester) return false;
      if (modalOffering !== 'all' && r.courseOfferingId !== modalOffering) return false;
      if (modalLevel !== 'all' && String(r.level) !== modalLevel) return false;
      if (modalStatus !== 'all' && r.status !== modalStatus) return false;
      return true;
    });
  }, [modalRows, modalSession, modalSemester, modalOffering, modalLevel, modalStatus]);

  const formatStatusLabel = (status: StudentEligibilityReport['status']) => {
    if (status === 'qualified') return 'QUALIFIED';
    if (status === 'no_session_recorded') return 'NO SESSION RECORDED';
    return 'NOT QUALIFIED';
  };

  const handleExecuteModalAction = async () => {
    if (modalExportData.length === 0) {
      toast.warning('No student records match the selected export parameters.');
      return;
    }

    const courseLabel = modalActiveOffering?.courseCode || 'All_Courses';

    if (modalMode === 'csv') {
      const csv = generateCSV(modalExportData, [
        { header: 'Matric Number', accessor: r => r.matricNumber },
        { header: 'Full Name', accessor: r => r.fullName },
        { header: 'Programme', accessor: r => r.programme },
        { header: 'Level', accessor: r => `${r.level}L` },
        { header: 'Attended Sessions', accessor: r => String(r.sessionsAttended) },
        { header: 'Total Sessions', accessor: r => String(r.totalSessions) },
        { header: 'Attendance Rate (%)', accessor: r => `${r.attendanceRate}%` },
        { header: 'Statutory Threshold (%)', accessor: r => `${r.threshold}%` },
        { header: 'Exam Clearance Status', accessor: r => formatStatusLabel(r.status) },
        { header: 'Course Code', accessor: r => r.courseCode },
      ]);
      downloadCSV(csv, `BCAMS_Exam_Clearance_${courseLabel}_${modalSession}_Level_${modalLevel}`);
      toast.success(`Exported ${modalExportData.length} clearance records to CSV`);
    } else {
      const printRes = await printTable<StudentEligibilityReport>(
        `University Examination Clearance Roster — ${courseLabel}`,
        modalExportData,
        [
          { header: 'Matric Number', accessor: r => r.matricNumber },
          { header: 'Full Name', accessor: r => r.fullName },
          { header: 'Course', accessor: r => r.courseCode },
          { header: 'Programme', accessor: r => r.programme },
          { header: 'Level', accessor: r => `${r.level}L` },
          { header: 'Attended', accessor: r => `${r.sessionsAttended}/${r.totalSessions}` },
          { header: 'Rate (%)', accessor: r => `${r.attendanceRate}%` },
          { header: 'Clearance Status', accessor: r => formatStatusLabel(r.status) },
        ],
        {
          institution: 'BCAMS Institutional Registry',
          date: new Date().toLocaleDateString(),
        },
      );
      if (printRes?.success) {
        toast.success('Roster sent to print queue');
      } else if (printRes && !printRes.cancelled) {
        toast.error(printRes.reason || 'Unable to open system print dialog.');
      }
    }

    setIsConfigModalOpen(false);
  };

  const columns: DataTableColumn<StudentEligibilityReport>[] = useMemo(() => [
    {
      key: 'student',
      header: 'Student Identification',
      sortable: true,
      sortFn: (a, b) => a.fullName.localeCompare(b.fullName),
      render: (r) => (
        <div>
          <span className="font-semibold text-xs text-foreground">{r.fullName}</span>
          <p className="font-mono text-[11px] text-muted-foreground mt-0.5">{r.matricNumber}</p>
        </div>
      ),
    },
    {
      key: 'programme',
      header: 'Course & Programme',
      render: (r) => (
        <div>
          <div className="flex items-center gap-1.5">
            {r.courseCode && (
              <Badge variant="secondary" className="font-mono text-[10px]">
                {r.courseCode}
              </Badge>
            )}
            <span className="text-xs text-foreground font-medium">{r.programme}</span>
          </div>
          <span className="text-[11px] text-muted-foreground block font-mono">
            {r.level} Level{r.academicSession ? ` • ${r.academicSession}` : ''}
          </span>
        </div>
      ),
    },
    {
      key: 'sessions',
      header: 'Lectures Attended',
      sortable: true,
      sortFn: (a, b) => a.sessionsAttended - b.sessionsAttended,
      render: (r) => (
        <div className="font-mono text-xs">
          <span className="font-semibold text-foreground">{r.sessionsAttended}</span>
          <span className="text-muted-foreground"> / {r.totalSessions} sessions</span>
        </div>
      ),
    },
    {
      key: 'attendanceRate',
      header: 'Attendance Rate',
      sortable: true,
      sortFn: (a, b) => a.attendanceRate - b.attendanceRate,
      render: (r) => (
        <div className="flex items-center gap-2">
          <div className="w-16 bg-muted rounded-full h-2 overflow-hidden">
            <div
              className={`h-full rounded-full ${
                r.status === 'qualified'
                  ? 'bg-emerald-500'
                  : r.status === 'no_session_recorded'
                    ? 'bg-slate-300'
                    : 'bg-rose-500'
              }`}
              style={{ width: `${Math.min(100, r.attendanceRate)}%` }}
            />
          </div>
          <span className="font-mono text-xs font-semibold text-foreground">
            {r.attendanceRate}%
          </span>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Exam Eligibility Status',
      sortable: true,
      sortFn: (a, b) => a.status.localeCompare(b.status),
      render: (r) => {
        if (r.status === 'no_session_recorded') {
          return (
            <Badge variant="outline" className="bg-slate-50 text-slate-600 border-slate-300 text-xs">
              No session recorded
            </Badge>
          );
        }
        if (r.status === 'qualified') {
          return (
            <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-300 gap-1 text-xs">
              Qualified
            </Badge>
          );
        }
        return (
          <Badge variant="outline" className="bg-rose-50 text-rose-700 border-rose-300 gap-1 text-xs">
            Not Qualified
          </Badge>
        );
      },
    },
  ], []);

  if (isInitialLoading) {
    return <PageSkeleton />;
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <Header
        title="Reports & Exam Clearance"
        actions={
          <div className="flex items-center gap-3">
            <CompactMetric
              label="Average Attendance"
              value={`${avgAttendance}%`}
              subValue={`threshold: ${requiredThreshold}%`}
            />

            {isHodUser && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsHodSigModalOpen(true)}
                className="gap-2 text-xs"
              >
                <PenTool className="h-3.5 w-3.5 text-primary" />
                HOD Signature
              </Button>
            )}

            {(isAdmin || isHodUser) && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsClearanceModalOpen(true)}
                className="gap-2 text-xs"
              >
                <FileCheck className="h-3.5 w-3.5 text-primary" />
                Clearance Passes
              </Button>
            )}

            <Button
              variant="outline"
              size="sm"
              onClick={() => handleOpenConfigModal('print')}
              className="gap-2 text-xs"
            >
              <Printer className="h-3.5 w-3.5" />
              Print Roster
            </Button>
            <Button
              size="sm"
              onClick={() => handleOpenConfigModal('csv')}
              className="gap-2 bg-primary hover:bg-primary-600 text-white text-xs font-semibold shadow-sm"
            >
              <Download className="h-3.5 w-3.5" />
              Export Clearance CSV
            </Button>
          </div>
        }
      />

      <div className="flex-1 overflow-y-auto p-6 space-y-4">
        {/* Filter Toolbar */}
        <div className="bg-white border border-border rounded-lg p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm">
          <div className="flex flex-wrap items-center gap-3 flex-1">
            <div className="relative min-w-[200px] flex-1 max-w-xs">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search student by name or matric..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8 text-xs h-9"
              />
            </div>

            {/* Academic Session Filter */}
            <div className="w-[170px]">
              <Select value={academicSessionFilter} onValueChange={setAcademicSessionFilter}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="Academic Session" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Sessions</SelectItem>
                  {academicSessionsList.map((s) => (
                    <SelectItem key={s.id} value={s.name}>
                      {s.name} {s.isCurrent ? '(Current)' : '(Historical)'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Department Filter (Super Admin ONLY, locked for HOD and Lecturers) */}
            {isAdmin && (
              <div className="w-[180px]">
                <Select value={selectedDept} onValueChange={setSelectedDept}>
                  <SelectTrigger className="h-9 text-xs">
                    <Building2 className="h-3.5 w-3.5 mr-1 text-muted-foreground" />
                    <SelectValue placeholder="All Departments" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Departments</SelectItem>
                    {departments.map((d) => (
                      <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {/* Semester Filter */}
            <div className="w-[120px]">
              <Select value={selectedSemester} onValueChange={setSelectedSemester}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="Semester" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Semesters</SelectItem>
                  <SelectItem value="1">Semester 1</SelectItem>
                  <SelectItem value="2">Semester 2</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Course Offering Dropdown ("All Courses" selectable without hiding others) */}
            <div className="w-[220px]">
              <Select value={selectedOffering} onValueChange={setSelectedOffering}>
                <SelectTrigger className="h-9 text-xs">
                  <BookOpen className="h-3.5 w-3.5 mr-1 text-muted-foreground" />
                  <SelectValue placeholder="All Courses">
                    {selectedOffering === 'all'
                      ? 'All Courses'
                      : currentOffering
                        ? `${currentOffering.courseCode} — ${currentOffering.courseTitle}`
                        : 'All Courses'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Courses</SelectItem>
                  {availableOfferings.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      {o.courseCode} — {o.courseTitle}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Academic Level Filter */}
            <div className="w-[120px]">
              <Select value={levelFilter} onValueChange={setLevelFilter}>
                <SelectTrigger className="h-9 text-xs">
                  <Layers className="h-3.5 w-3.5 mr-1 text-muted-foreground" />
                  <SelectValue placeholder="All Levels" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Levels</SelectItem>
                  {availableLevels.length === 0 ? (
                    <SelectItem value="__none__" disabled>No levels configured</SelectItem>
                  ) : (
                    availableLevels.map((lvl) => (
                      <SelectItem key={lvl} value={String(lvl)}>{lvl}L</SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
            </div>

            {/* Qualification Status Filter */}
            <div className="w-[175px]">
              <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as any)}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="Clearance Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Statuses</SelectItem>
                  <SelectItem value="qualified">Qualified</SelectItem>
                  <SelectItem value="not_qualified">Not Qualified</SelectItem>
                  <SelectItem value="no_session_recorded">No session recorded</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="text-xs text-muted-foreground font-medium">
            {isFetchingReport ? 'Refreshing... ' : ''}
            Displaying <strong className="text-foreground">{filteredReports.length}</strong> clearance records
          </div>
        </div>

        {/* Report Table without Row Selection */}
        <div className="bg-white border border-border rounded-lg shadow-sm">
          <DataTable
            columns={columns}
            data={filteredReports}
            keyField="rowKey"
            pageSize={25}
            pageSizeOptions={[10, 25, 50, 100]}
            emptyTitle="No Attendance Records"
            emptyDescription="No enrolled courses or attendance records match the current filter selection."
          />
        </div>
      </div>

      {/* Configurable Export & Print Modal */}
      <Dialog open={isConfigModalOpen} onOpenChange={setIsConfigModalOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              {modalMode === 'csv' ? 'Configure Clearance CSV Export' : 'Configure Print Examination Roster'}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Customize the filters applied to the generated examination clearance dataset.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-muted-foreground font-medium">Academic Session</label>
                <Select value={modalSession} onValueChange={setModalSession}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Sessions</SelectItem>
                    {academicSessionsList.map((s) => (
                      <SelectItem key={s.id} value={s.name}>
                        {s.name} {s.isCurrent ? '(Current)' : '(Historical)'}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <label className="text-muted-foreground font-medium">Semester</label>
                <Select value={modalSemester} onValueChange={setModalSemester}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Semesters</SelectItem>
                    <SelectItem value="1">Semester 1</SelectItem>
                    <SelectItem value="2">Semester 2</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {isAdmin && (
                <div className="space-y-1">
                  <label className="text-muted-foreground font-medium">Department</label>
                  <Select value={modalDept} onValueChange={setModalDept}>
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue placeholder="Department" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Departments</SelectItem>
                      {departments.map((d) => (
                        <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              <div className="space-y-1">
                <label className="text-muted-foreground font-medium">Academic Level</label>
                <Select value={modalLevel} onValueChange={setModalLevel}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue placeholder="All Levels" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Levels</SelectItem>
                    {modalAvailableLevels.length === 0 ? (
                      <SelectItem value="__none__" disabled>No levels configured</SelectItem>
                    ) : (
                      modalAvailableLevels.map((lvl) => (
                        <SelectItem key={lvl} value={String(lvl)}>{lvl}L</SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1 col-span-2">
                <label className="text-muted-foreground font-medium">Course Offering</label>
                <Select value={modalOffering} onValueChange={setModalOffering}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue placeholder="All Courses" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Courses</SelectItem>
                    {modalOfferings.map((o) => (
                      <SelectItem key={o.id} value={o.id}>
                        {o.courseCode} — {o.courseTitle}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1 col-span-2">
                <label className="text-muted-foreground font-medium">Clearance Outcome</label>
                <Select value={modalStatus} onValueChange={setModalStatus}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue placeholder="All Outcomes" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Outcomes</SelectItem>
                    <SelectItem value="qualified">Qualified Only (&gt;= {modalThreshold}%)</SelectItem>
                    <SelectItem value="not_qualified">Not Qualified Only (&lt; {modalThreshold}%)</SelectItem>
                    <SelectItem value="no_session_recorded">No session recorded</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="bg-slate-50 border border-border rounded-lg p-3 space-y-1.5">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Course Selected:</span>
                <span className="font-semibold text-foreground font-mono">{modalActiveOffering?.courseCode || 'All Courses'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Statutory Policy Threshold:</span>
                <span className="font-mono text-primary font-bold">{modalThreshold}% attendance</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Records Matching Configuration:</span>
                <span className="font-bold text-foreground">
                  {modalExportData.length} records
                </span>
              </div>
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" size="sm" onClick={() => setIsConfigModalOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={modalExportData.length === 0}
              onClick={handleExecuteModalAction}
              className="gap-1.5"
            >
              {modalMode === 'csv' ? <Download className="h-3.5 w-3.5" /> : <Printer className="h-3.5 w-3.5" />}
              {modalMode === 'csv' ? 'Download Filtered CSV' : 'Print Filtered Roster'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <HodSignatureModal
        isOpen={isHodSigModalOpen}
        onClose={() => setIsHodSigModalOpen(false)}
      />

      <ClearancePassesDialog
        isOpen={isClearanceModalOpen}
        onClose={() => setIsClearanceModalOpen(false)}
        offering={currentOffering}
        availableOfferings={availableOfferings}
        departmentId={selectedDept}
        isSuperAdmin={isAdmin}
        onOpenSignatureModal={() => setIsHodSigModalOpen(true)}
      />
    </div>
  );
}
