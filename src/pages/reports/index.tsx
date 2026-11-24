/**
 * Reports & Clearance Analytics Page
 */
import React, { useEffect, useState, useMemo } from 'react';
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
import { generateCSV, downloadCSV, printTable, evaluateAttendanceQualification } from '@/domain';
import { isSuperAdmin, isHOD, isLecturer } from '@/lib/permissions';
import type { CourseOffering, Department, Student, Session } from '@/types';
import type { CourseOfferingRoster } from '@/api/types';
import { HodSignatureModal } from './hod-signature-modal';
import { ClearancePassesDialog } from './clearance-passes-dialog';
import {
  Download, Printer, CheckCircle2,
  XCircle, Building2, BookOpen, Search, Layers,
  PenTool, FileCheck,
} from 'lucide-react';

export interface StudentEligibilityReport {
  studentId: string;
  matricNumber: string;
  fullName: string;
  programme: string;
  level: number;
  sessionsAttended: number;
  totalSessions: number;
  attendanceRate: number;
  unroundedRate: number;
  threshold: number;
  status: 'qualified' | 'not_qualified';
}

export function ReportsPage() {
  const { user } = useAuthStore();
  const { toast } = useToast();

  const [departments, setDepartments] = useState<Department[]>([]);
  const [allOfferings, setAllOfferings] = useState<CourseOffering[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const { sessions: academicSessionsList, activeSession, fetchSessions } = useAcademicSessionStore();
  const hasInitializedSession = React.useRef(false);

  // Filters
  const [academicSessionFilter, setAcademicSessionFilter] = useState<string>('all');
  const [selectedDept, setSelectedDept] = useState<string>(
    user?.role === 'hod' ? (user.departmentId || 'all') : 'all'
  );
  const [selectedSemester, setSelectedSemester] = useState<string>('all');
  const [selectedOffering, setSelectedOffering] = useState<string>('all');
  const [levelFilter, setLevelFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'qualified' | 'not_qualified'>('all');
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

  useEffect(() => {
    fetchSessions();
  }, [fetchSessions]);

  useEffect(() => {
    if (activeSession && !hasInitializedSession.current) {
      hasInitializedSession.current = true;
      setAcademicSessionFilter(activeSession.name);
      setModalSession(activeSession.name);
    }
  }, [activeSession]);

  // Clearance Passes & HOD Signature Modals (D4)
  const [isHodSigModalOpen, setIsHodSigModalOpen] = useState(false);
  const [isClearanceModalOpen, setIsClearanceModalOpen] = useState(false);

  const isAdmin = isSuperAdmin(user);
  const isHodUser = isHOD(user);
  const isLecturerUser = isLecturer(user);

  useEffect(() => {
    let isMounted = true;
    async function loadData() {
      setIsLoading(true);
      try {
        const scopeDeptId = isHodUser ? user?.departmentId : undefined;
        const lecturerId = isLecturerUser ? (user?.staffPersonId || user?.staffId || user?.id) : undefined;
        const [deptsData, offsData, studsData, sessData] = await Promise.all([
          api.getDepartments(),
          api.getCourseOfferings(scopeDeptId, lecturerId),
          api.getStudents(scopeDeptId),
          api.getSessions(scopeDeptId, lecturerId),
        ]);

        if (!isMounted) return;

        // Scoping for offerings is enforced at the API/query boundary:
        const filteredOfferings = offsData;

        setDepartments(deptsData);
        setAllOfferings(filteredOfferings);
        setStudents(studsData);
        setSessions(sessData);

        if (filteredOfferings.length > 0) {
          const firstOffering = filteredOfferings[0];
          setSelectedOffering(firstOffering.id);
          try {
            const rosterData = await api.getCourseOfferingRoster(firstOffering.id);
            if (isMounted) {
              setCurrentRoster(rosterData);
              setModalRoster(rosterData);
            }
          } catch (e) {
            console.error('Failed to prefetch roster:', e);
          }
        }
      } catch (err) {
        console.error('Failed to load reports data:', err);
        toast.error('Failed to load analytics records');
      } finally {
        if (isMounted) setIsLoading(false);
      }
    }

    loadData();
    return () => { isMounted = false; };
  }, [user, isAdmin, isHodUser, isLecturerUser]);

  // Derived available student academic levels from domain
  const availableLevels = useMemo(() => {
    const set = new Set<number>([100, 200, 300, 400, 500]);
    students.forEach(s => {
      const lvl = s.currentLevel || s.level;
      if (lvl) set.add(lvl);
    });
    return Array.from(set).sort((a, b) => a - b);
  }, [students]);

  // Offerings filtered by department, academic session, and semester
  const availableOfferings = useMemo(() => {
    return allOfferings.filter(o => {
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

  // Set default offering when available offerings change
  useEffect(() => {
    if (selectedOffering === 'all' || !availableOfferings.some(o => o.id === selectedOffering)) {
      if (availableOfferings.length > 0) {
        setSelectedOffering(availableOfferings[0].id);
      } else {
        setSelectedOffering('all');
      }
    }
  }, [availableOfferings, selectedOffering]);

  const currentOffering = useMemo(() => {
    return availableOfferings.find(o => o.id === selectedOffering) || availableOfferings[0] || null;
  }, [availableOfferings, selectedOffering]);

  const [currentRoster, setCurrentRoster] = useState<CourseOfferingRoster | null>(null);
  const [isLoadingRoster, setIsLoadingRoster] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    if (!currentOffering) {
      setCurrentRoster(null);
      return;
    }
    setIsLoadingRoster(true);
    api.getCourseOfferingRoster(currentOffering.id)
      .then((rosterData) => {
        if (isCurrent) setCurrentRoster(rosterData);
      })
      .catch((err) => {
        console.error('Failed to load offering roster:', err);
        if (isCurrent) setCurrentRoster(null);
      })
      .finally(() => {
        if (isCurrent) setIsLoadingRoster(false);
      });
    return () => { isCurrent = false; };
  }, [currentOffering?.id]);

  const requiredThreshold = useMemo(() => {
    return currentOffering?.departmentId === 'dept-cs' ? 80 : 70;
  }, [currentOffering]);

  const totalCourseSessions = useMemo(() => {
    if (!currentOffering) return 0;
    const count = sessions.filter(s =>
      s.courseOfferingId === currentOffering.id || s.courseCode === currentOffering.courseCode
    ).length;
    return count;
  }, [sessions, currentOffering]);

  // Authoritative Attendance Qualification derived strictly from backend roster rows:
  const allStudentReports = useMemo(() => {
    if (!currentOffering || !currentRoster || !currentRoster.roster) return [];
    if (isLecturerUser && !currentOffering) return [];

    const scopedRoster = selectedDept !== 'all'
      ? currentRoster.roster.filter(r => {
          const s = students.find(st => st.id === r.studentId || st.matricNumber === r.matricNumber);
          return s ? s.departmentId === selectedDept : true;
        })
      : isHodUser && user?.departmentId
        ? currentRoster.roster.filter(r => {
            const s = students.find(st => st.id === r.studentId || st.matricNumber === r.matricNumber);
            return s ? s.departmentId === user.departmentId : true;
          })
        : currentRoster.roster;

    return scopedRoster.map((r) => {
      const s = students.find(st => st.id === r.studentId || st.matricNumber === r.matricNumber);
      return {
        studentId: r.studentId,
        matricNumber: r.matricNumber,
        fullName: r.fullName,
        programme: s?.currentProgramme || s?.programme || 'B.Sc. Degree',
        level: r.level || s?.currentLevel || s?.level || 100,
        sessionsAttended: r.attendedSessions,
        totalSessions: r.totalEligibleSessions,
        attendanceRate: r.attendancePercentage,
        unroundedRate: r.attendancePercentage,
        threshold: r.requiredPercentage,
        status: r.isEligible ? 'qualified' : 'not_qualified',
      } as StudentEligibilityReport;
    });
  }, [currentOffering, currentRoster, selectedDept, isHodUser, user?.departmentId, students, isLecturerUser]);

  // Filtered reports
  const filteredReports = useMemo(() => {
    return allStudentReports.filter(r => {
      if (levelFilter !== 'all' && String(r.level) !== levelFilter) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchName = r.fullName.toLowerCase().includes(q);
        const matchMatric = r.matricNumber.toLowerCase().includes(q);
        const matchProg = r.programme.toLowerCase().includes(q);
        if (!matchName && !matchMatric && !matchProg) return false;
      }
      return true;
    });
  }, [allStudentReports, levelFilter, statusFilter, searchQuery]);

  // Average attendance derived strictly from filtered dataset
  const avgAttendance = useMemo(() => {
    if (filteredReports.length === 0) return 0;
    const sum = filteredReports.reduce((acc, r) => acc + r.attendanceRate, 0);
    return Math.round(sum / filteredReports.length);
  }, [filteredReports]);

  // Open Configurable Export / Print Modal
  const handleOpenConfigModal = (mode: 'csv' | 'print') => {
    setModalMode(mode);
    setModalSession(academicSessionFilter);
    setModalDept(selectedDept);
    setModalSemester(selectedSemester);
    setModalOffering(selectedOffering);
    setModalLevel(levelFilter);
    setModalStatus(statusFilter);
    setIsConfigModalOpen(true);
  };

  // Modal-filtered offerings
  const modalOfferings = useMemo(() => {
    return allOfferings.filter(o => {
      if (modalSession !== 'all' && o.academicSession && o.academicSession !== modalSession) return false;
      if (modalDept !== 'all' && o.departmentId !== modalDept) return false;
      if (modalSemester !== 'all' && o.semester && String(o.semester) !== modalSemester) return false;
      return true;
    });
  }, [allOfferings, modalSession, modalDept, modalSemester]);

  const modalActiveOffering = useMemo(() => {
    return modalOfferings.find(o => o.id === modalOffering) || modalOfferings[0] || null;
  }, [modalOfferings, modalOffering]);

  const modalThreshold = useMemo(() => {
    return modalActiveOffering?.departmentId === 'dept-cs' ? 80 : 70;
  }, [modalActiveOffering]);

  const [modalRoster, setModalRoster] = useState<CourseOfferingRoster | null>(null);

  useEffect(() => {
    let isCurrent = true;
    if (!modalActiveOffering) {
      setModalRoster(null);
      return;
    }
    if (currentOffering && modalActiveOffering.id === currentOffering.id) {
      setModalRoster(currentRoster);
      return;
    }
    api.getCourseOfferingRoster(modalActiveOffering.id)
      .then((data) => {
        if (isCurrent) setModalRoster(data);
      })
      .catch(() => {
        if (isCurrent) setModalRoster(null);
      });
    return () => { isCurrent = false; };
  }, [modalActiveOffering?.id, currentOffering?.id, currentRoster]);

  // Modal dataset computation from real roster data
  const modalExportData = useMemo(() => {
    if (!modalActiveOffering || !modalRoster || !modalRoster.roster) return [];
    if (isLecturerUser && !modalActiveOffering) return [];

    const scopedRoster = modalDept !== 'all'
      ? modalRoster.roster.filter(r => {
          const s = students.find(st => st.id === r.studentId || st.matricNumber === r.matricNumber);
          return s ? s.departmentId === modalDept : true;
        })
      : isHodUser && user?.departmentId
        ? modalRoster.roster.filter(r => {
            const s = students.find(st => st.id === r.studentId || st.matricNumber === r.matricNumber);
            return s ? s.departmentId === user.departmentId : true;
          })
        : modalRoster.roster;

    return scopedRoster
      .map((r) => {
        const s = students.find(st => st.id === r.studentId || st.matricNumber === r.matricNumber);
        return {
          studentId: r.studentId,
          matricNumber: r.matricNumber,
          fullName: r.fullName,
          programme: s?.currentProgramme || s?.programme || 'B.Sc. Degree',
          level: r.level || s?.currentLevel || s?.level || 100,
          sessionsAttended: r.attendedSessions,
          totalSessions: r.totalEligibleSessions,
          attendanceRate: r.attendancePercentage,
          unroundedRate: r.attendancePercentage,
          threshold: r.requiredPercentage,
          status: r.isEligible ? 'qualified' : 'not_qualified',
        } as StudentEligibilityReport;
      })
      .filter(r => {
        if (modalLevel !== 'all' && String(r.level) !== modalLevel) return false;
        if (modalStatus !== 'all' && r.status !== modalStatus) return false;
        return true;
      });
  }, [modalActiveOffering, modalRoster, isLecturerUser, modalDept, isHodUser, user?.departmentId, students, modalLevel, modalStatus]);

  // Execute export or print from configurable modal
  const handleExecuteModalAction = () => {
    if (modalExportData.length === 0) {
      toast.warning('No student records match the selected export parameters.');
      return;
    }

    const courseLabel = modalActiveOffering?.courseCode || 'Course';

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
        { header: 'Exam Clearance Status', accessor: r => r.status === 'qualified' ? 'QUALIFIED' : 'NOT QUALIFIED' },
      ]);
      downloadCSV(csv, `BCAMS_Exam_Clearance_${courseLabel}_${modalSession}_Level_${modalLevel}`);
      toast.success(`Exported ${modalExportData.length} clearance records to CSV`);
    } else {
      printTable<StudentEligibilityReport>(
        `University Examination Clearance Roster — ${courseLabel}`,
        modalExportData,
        [
          { header: 'Matric Number', accessor: r => r.matricNumber },
          { header: 'Full Name', accessor: r => r.fullName },
          { header: 'Programme', accessor: r => r.programme },
          { header: 'Level', accessor: r => `${r.level}L` },
          { header: 'Attended', accessor: r => `${r.sessionsAttended}/${r.totalSessions}` },
          { header: 'Rate (%)', accessor: r => `${r.attendanceRate}%` },
          { header: 'Clearance Status', accessor: r => r.status === 'qualified' ? 'QUALIFIED' : 'NOT QUALIFIED' },
        ],
        {
          institution: 'FAMSAS College of Health Science & Technology, Keffi',
          date: new Date().toLocaleDateString(),
        }
      );
      toast.success('Roster sent to print queue');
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
      header: 'Academic Programme',
      render: (r) => (
        <div>
          <span className="text-xs text-foreground font-medium">{r.programme}</span>
          <span className="text-[11px] text-muted-foreground block font-mono">{r.level} Level</span>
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
              className={`h-full rounded-full ${r.status === 'qualified' ? 'bg-emerald-500' : 'bg-rose-500'}`}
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

  if (isLoading) {
    return <PageSkeleton />;
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <Header
        title="Reports & Exam Clearance"
        actions={
          <div className="flex items-center gap-3">
            {/* Reusable compact metric for Average Attendance */}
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
                  {academicSessionsList.length > 0 ? (
                    academicSessionsList.map((s) => (
                      <SelectItem key={s.id} value={s.name}>
                        {s.name} {s.isCurrent ? '(Current)' : '(Historical)'}
                      </SelectItem>
                    ))
                  ) : (
                    <>
                      <SelectItem value="2026/2027">2026/2027 (Current)</SelectItem>
                      <SelectItem value="2025/2026">2025/2026 (Historical)</SelectItem>
                    </>
                  )}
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
                    {departments.map(d => (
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

            {/* Course Offering Dropdown (Scoped to Lecturer when lecturer is logged in) */}
            <div className="w-[220px]">
              <Select value={selectedOffering} onValueChange={setSelectedOffering}>
                <SelectTrigger className="h-9 text-xs">
                  <BookOpen className="h-3.5 w-3.5 mr-1 text-muted-foreground" />
                  <SelectValue placeholder="Select Course">
                    {currentOffering ? `${currentOffering.courseCode} — ${currentOffering.courseTitle}` : undefined}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {availableOfferings.map(o => (
                    <SelectItem key={o.id} value={o.id}>
                      {o.courseCode} — {o.courseTitle}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Academic Level Filter (Section 14) */}
            <div className="w-[120px]">
              <Select value={levelFilter} onValueChange={setLevelFilter}>
                <SelectTrigger className="h-9 text-xs">
                  <Layers className="h-3.5 w-3.5 mr-1 text-muted-foreground" />
                  <SelectValue placeholder="All Levels" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Levels</SelectItem>
                  {availableLevels.map(lvl => (
                    <SelectItem key={lvl} value={String(lvl)}>{lvl}L</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Qualification Status Filter (Section 12: Qualified vs Not Qualified) */}
            <div className="w-[160px]">
              <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as any)}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="Clearance Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Statuses</SelectItem>
                  <SelectItem value="qualified">Qualified</SelectItem>
                  <SelectItem value="not_qualified">Not Qualified</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="text-xs text-muted-foreground font-medium">
            Displaying <strong className="text-foreground">{filteredReports.length}</strong> clearance records
          </div>
        </div>

        {/* Report Table without Row Selection (Section 13) */}
        <div className="bg-white border border-border rounded-lg shadow-sm">
          <DataTable
            columns={columns}
            data={filteredReports}
            keyField="studentId"
            pageSize={25}
            pageSizeOptions={[10, 25, 50, 100]}
            emptyTitle="No Attendance Records"
            emptyDescription="No attendance sessions have been conducted for this course offering yet."
          />
        </div>
      </div>

      {/* Configurable Export & Print Modal (Section 15) */}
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
            {/* Filter Configuration Grid */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-muted-foreground font-medium">Academic Session</label>
                <Select value={modalSession} onValueChange={setModalSession}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Sessions</SelectItem>
                    {academicSessionsList.length > 0 ? (
                      academicSessionsList.map((s) => (
                        <SelectItem key={s.id} value={s.name}>
                          {s.name} {s.isCurrent ? '(Current)' : '(Historical)'}
                        </SelectItem>
                      ))
                    ) : (
                      <>
                        <SelectItem value="2026/2027">2026/2027 (Current)</SelectItem>
                        <SelectItem value="2025/2026">2025/2026 (Historical)</SelectItem>
                      </>
                    )}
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
                      {departments.map(d => (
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
                    {availableLevels.map(lvl => (
                      <SelectItem key={lvl} value={String(lvl)}>{lvl}L</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1 col-span-2">
                <label className="text-muted-foreground font-medium">Course Offering</label>
                <Select value={modalOffering} onValueChange={setModalOffering}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue placeholder="Select Course" />
                  </SelectTrigger>
                  <SelectContent>
                    {modalOfferings.map(o => (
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
                    <SelectItem value="all">All Outcomes (Qualified & Not Qualified)</SelectItem>
                    <SelectItem value="qualified">Qualified Only (&gt;= {modalThreshold}%)</SelectItem>
                    <SelectItem value="not_qualified">Not Qualified Only (&lt; {modalThreshold}%)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Realtime Matching Summary */}
            <div className="bg-slate-50 border border-border rounded-lg p-3 space-y-1.5">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Course Selected:</span>
                <span className="font-semibold text-foreground font-mono">{modalActiveOffering?.courseCode || 'All'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Statutory Policy Threshold:</span>
                <span className="font-mono text-primary font-bold">{modalThreshold}% attendance</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Records Matching Configuration:</span>
                <span className="font-bold text-foreground">
                  {modalExportData.length} students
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
        departmentId={selectedDept}
        isSuperAdmin={isAdmin}
      />
    </div>
  );
}
