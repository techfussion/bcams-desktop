/**
 * Students Page — Remediated & Scope-Aware
 */
import React, { useEffect, useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Header } from '@/components/layout/header';
import { DataTable, type DataTableColumn } from '@/components/common/data-table';
import { PersonFormDialog, parseNameTokens } from '@/components/people';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { PageSkeleton } from '@/components/common/empty-error-states';
import { api } from '@/api';
import { useAuthStore } from '@/stores/auth-store';
import { useToast } from '@/hooks';
import { canManageStudents } from '@/lib/permissions';
import { generateCSV, downloadCSV } from '@/domain';
import { BulkImportDialog } from '@/components/common/bulk-import-dialog';
import type { Student, Department, AcademicEnrollment, AcademicSession, Course, CourseEnrollment, CourseOffering } from '@/types';
import {
  Plus, Upload, Download, Search, Building2, Edit2, History, BookOpen, Trash2
} from 'lucide-react';

const statusVariants: Record<string, 'success' | 'warning' | 'muted' | 'destructive'> = {
  active: 'success',
  inactive: 'muted',
  withdrawn: 'destructive',
  graduated: 'muted',
  suspended: 'destructive',
};

const SAMPLE_STUDENT_CSV = "Matriculation Number,Full Name,Level,Department Code,Programme,Email,Phone\n" +
  "CSC/2026/0101,Chinedu Joseph Okafor,200,CSC,B.Sc. Computer Science,chinedu.okafor@institution.edu.ng,08012345678\n" +
  "CSC/2026/0102,Zainab Aliyu,300,CSC,B.Sc. Computer Science,zainab.aliyu@institution.edu.ng,08098765432\n" +
  "CSC/2026/0045,Amina Ibrahim,200,CSC,B.Sc. Computer Science,amina.ibrahim@institution.edu.ng,08087654321";

export function StudentsPage() {
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const { toast } = useToast();

  const [students, setStudents] = useState<Student[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRegisterModalOpen, setIsRegisterModalOpen] = useState(false);
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);

  // Filtering
  const [searchQuery, setSearchQuery] = useState('');
  const [levelFilter, setLevelFilter] = useState('all');
  const [deptFilter, setDeptFilter] = useState('all');

  // Bulk Import state
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);

  // Edit Student State (Section 19)
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [studentToEdit, setStudentToEdit] = useState<Student | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editProgramme, setEditProgramme] = useState('');
  const [editStatus, setEditStatus] = useState<string>('active');
  const [isUpdatingStudent, setIsUpdatingStudent] = useState(false);

  // Academic Progression Modal State
  const [isProgressionModalOpen, setIsProgressionModalOpen] = useState(false);
  const [studentForProgression, setStudentForProgression] = useState<Student | null>(null);
  const [studentEnrollments, setStudentEnrollments] = useState<AcademicEnrollment[]>([]);
  const [isLoadingEnrollments, setIsLoadingEnrollments] = useState(false);
  const [academicSessions, setAcademicSessions] = useState<AcademicSession[]>([]);
  const [progOutcome, setProgOutcome] = useState<'promote' | 'repeat' | 'graduated'>('promote');
  const [progRemarks, setProgRemarks] = useState('');
  const [isAddingProgression, setIsAddingProgression] = useState(false);
  const [availableCourses, setAvailableCourses] = useState<Course[]>([]);

  // Course Enrolment Modal State
  const [isCourseEnrolModalOpen, setIsCourseEnrolModalOpen] = useState(false);
  const [studentForCourseEnrol, setStudentForCourseEnrol] = useState<Student | null>(null);
  const [studentEnrolledOfferings, setStudentEnrolledOfferings] = useState<CourseOffering[]>([]);
  const [activeSessionOfferings, setActiveSessionOfferings] = useState<CourseOffering[]>([]);
  const [selectedOfferingToEnrol, setSelectedOfferingToEnrol] = useState('');
  const [isLoadingCourseEnrol, setIsLoadingCourseEnrol] = useState(false);
  const [isEnrollingCourse, setIsEnrollingCourse] = useState(false);

  // Export Modal state
  const [allAcademicEnrollments, setAllAcademicEnrollments] = useState<AcademicEnrollment[]>([]);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [exportAcademicSession, setExportAcademicSession] = useState('all');
  const [exportSemester, setExportSemester] = useState('all');
  const [exportDept, setExportDept] = useState('all');
  const [exportLevel, setExportLevel] = useState('all');
  const [exportStatus, setExportStatus] = useState('all');
  const [isExporting, setIsExporting] = useState(false);

  const loadData = async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const scopeDeptId = user?.role === 'hod' ? user.departmentId : undefined;
      const [studs, depts, crs, enrolls, sess] = await Promise.all([
        api.getStudents(scopeDeptId).catch(() => []),
        api.getDepartments().catch(() => []),
        api.getCourses().catch(() => []),
        api.getAcademicEnrollments().catch(() => []),
        api.getAcademicSessions().catch(() => []),
      ]);
      setStudents(studs || []);
      setDepartments(depts || []);
      setAvailableCourses(crs || []);
      setAllAcademicEnrollments(enrolls || []);
      setAcademicSessions(sess || []);
      if (sess && sess.length > 0) {
        const curr = sess.find((s: any) => s.isCurrent) || sess[0];
        setExportAcademicSession(curr.name || curr.id);
      }
    } catch (err) {
      console.error('Failed to load students:', err);
      toast.error('Failed to load student records');
    } finally {
      if (!silent) setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [user]);

  const handleStudentCreated = async (newStudent: Student) => {
    try {
      const sAny = newStudent as any;
      const created = await api.createStudent({
        matricNumber: newStudent.matricNumber,
        fullName: newStudent.fullName,
        firstName: sAny.firstName,
        middleName: sAny.middleName,
        lastName: sAny.lastName,
        departmentId: newStudent.departmentId,
        level: newStudent.level,
        programme: newStudent.programme,
        email: sAny.email,
        phone: sAny.phone,
      } as any);
      setStudents(prev => [created, ...prev]);
      toast.success(`${newStudent.fullName} (${newStudent.matricNumber}) was successfully registered.`);
      await loadData();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to register student');
      throw err;
    }
  };

  // Open Edit Modal
  const handleOpenEdit = (student: Student) => {
    setStudentToEdit(student);
    const cleanPersonName = [student.firstName, student.middleName, student.lastName].filter(Boolean).join(' ') || student.fullName;
    setEditFullName(cleanPersonName);
    setEditEmail(student.email || student.contactEmail || '');
    setEditPhone(student.phone || student.contactPhone || '');
    setEditProgramme(student.currentProgramme || student.programme || '');
    setEditStatus(student.status || student.lifecycleStatus || 'active');
    setIsEditModalOpen(true);
  };

  // Save Edit Student
  const handleSaveEdit = async () => {
    if (!studentToEdit) return;
    setIsUpdatingStudent(true);
    try {
      const parsed = parseNameTokens(editFullName);
      const updated = await api.updateStudent(studentToEdit.id, {
        fullName: editFullName,
        firstName: parsed.firstName,
        middleName: parsed.middleName,
        lastName: parsed.lastName,
        contactEmail: editEmail,
        email: editEmail,
        contactPhone: editPhone,
        phone: editPhone,
        currentProgramme: editProgramme,
        programme: editProgramme,
        status: editStatus as any,
        lifecycleStatus: editStatus as any,
      });

      setStudents(prev => prev.map(s => s.id === updated.id ? updated : s));
      toast.success(`Updated record for ${updated.fullName} (${updated.matricNumber})`);
      setIsEditModalOpen(false);
      await loadData();
    } catch (err) {
      toast.error('Failed to update student details');
    } finally {
      setIsUpdatingStudent(false);
    }
  };

  // Open Progression & Enrollment Modal
  const handleOpenProgression = async (student: Student) => {
    setStudentForProgression(student);
    setIsProgressionModalOpen(true);
    setIsLoadingEnrollments(true);
    setProgOutcome('promote');
    setProgRemarks('');
    try {
      const enrollments = await api.getAcademicEnrollments(student.id);
      setStudentEnrollments(enrollments || []);
    } catch (err) {
      toast.error('Failed to load student academic enrollment history');
    } finally {
      setIsLoadingEnrollments(false);
    }
  };

  // Add Academic Progression (Section 20 & 21)
  const handleAddProgression = async () => {
    if (!studentForProgression) return;
    setIsAddingProgression(true);
    try {
      const created = await api.recordProgression({
        studentId: studentForProgression.id,
        outcome: progOutcome,
        remarks: progRemarks || undefined,
      });

      const updatedHistory = await api.getAcademicEnrollments(studentForProgression.id);
      setStudentEnrollments(updatedHistory || [created, ...studentEnrollments]);

      const updatedLevel = created.level || studentForProgression.level;
      const updatedSession = typeof created.academicSession === 'object'
        ? (created.academicSession as any)?.name
        : (created.academicSession || studentForProgression.currentSession);
      const isGraduated = progOutcome === 'graduated' || created.status === 'graduated' || created.status === 'GRADUATED';

      setStudentForProgression(prev => prev ? {
        ...prev,
        currentLevel: updatedLevel,
        currentSession: updatedSession,
        level: updatedLevel,
        status: isGraduated ? 'graduated' : prev.status,
      } : prev);

      setStudents(prev => prev.map(s => s.id === studentForProgression.id ? {
        ...s,
        currentLevel: updatedLevel,
        currentSession: updatedSession,
        level: updatedLevel,
        status: isGraduated ? 'graduated' : s.status,
        academicSession: updatedSession,
      } : s));

      toast.success(`Recorded academic progression for ${studentForProgression.fullName}: ${progOutcome.toUpperCase()}`);
      setProgRemarks('');
      await loadData(true);
    } catch (err: any) {
      const msg = err?.message || 'Failed to record academic progression';
      toast.error(msg);
    } finally {
      setIsAddingProgression(false);
    }
  };

  // Open Course Enrolment Modal
  const handleOpenCourseEnrol = async (student: Student) => {
    setStudentForCourseEnrol(student);
    setIsCourseEnrolModalOpen(true);
    setIsLoadingCourseEnrol(true);
    try {
      const scopeDeptId = user?.role === 'hod' ? user.departmentId : undefined;
      const [allOfferings, enrolled] = await Promise.all([
        api.getCourseOfferings(scopeDeptId),
        api.getStudentCourseEnrollments(student.id),
      ]);
      const currSessionObj = academicSessions.find(s => s.isCurrent);
      const currSession = currSessionObj?.name;
      const activeOfferings = currSessionObj
        ? allOfferings.filter((o: CourseOffering) =>
            !o.academicSession || o.academicSession === currSession || o.academicSession === currSessionObj.id
          )
        : allOfferings;
      setActiveSessionOfferings(activeOfferings);
      setStudentEnrolledOfferings(enrolled);
      if (activeOfferings.length > 0) {
        setSelectedOfferingToEnrol(activeOfferings[0].id);
      } else {
        setSelectedOfferingToEnrol('');
      }
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load course offerings');
    } finally {
      setIsLoadingCourseEnrol(false);
    }
  };

  // Enrol Student in Course Offering
  const handleEnrolStudentInCourse = async () => {
    if (!studentForCourseEnrol || !selectedOfferingToEnrol) return;
    setIsEnrollingCourse(true);
    try {
      await api.enrollStudentInCourse(selectedOfferingToEnrol, studentForCourseEnrol.id, 'CORE');
      const offeringObj = activeSessionOfferings.find(o => o.id === selectedOfferingToEnrol);
      toast.success(`Enrolled ${studentForCourseEnrol.fullName} in ${offeringObj?.courseCode || 'course'}`);
      const updatedEnrolled = await api.getStudentCourseEnrollments(studentForCourseEnrol.id);
      setStudentEnrolledOfferings(updatedEnrolled);
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to enrol student in course');
    } finally {
      setIsEnrollingCourse(false);
    }
  };

  // Unenrol Student from Course Offering
  const handleUnenrollStudentFromCourse = async (offeringId: string) => {
    if (!studentForCourseEnrol) return;
    try {
      await api.unenrollStudentFromCourse(offeringId, studentForCourseEnrol.id);
      toast.success('Successfully removed course enrolment');
      const updatedEnrolled = await api.getStudentCourseEnrollments(studentForCourseEnrol.id);
      setStudentEnrolledOfferings(updatedEnrolled);
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to remove course enrolment');
    }
  };

  // Filtered dataset
  const filteredStudents = useMemo(() => {
    return students.filter(s => {
      if (levelFilter !== 'all' && (s.currentLevel || s.level) !== Number(levelFilter)) return false;
      if (deptFilter !== 'all' && s.departmentId !== deptFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchName = s.fullName.toLowerCase().includes(q);
        const matchMatric = s.matricNumber.toLowerCase().includes(q);
        const matchProg = (s.currentProgramme || s.programme || '').toLowerCase().includes(q);
        if (!matchName && !matchMatric && !matchProg) return false;
      }
      return true;
    });
  }, [students, levelFilter, deptFilter, searchQuery]);



  // Filtered dataset for Export Modal
  const exportMatchingStudents = useMemo(() => {
    return students.filter(s => {
      // 1. Department filter (Enforce scoping: HOD locked to user.departmentId; Super Admin uses exportDept)
      const effectiveDept = user?.role === 'hod' ? user?.departmentId : (user?.role === 'super_admin' ? exportDept : user?.departmentId);
      if (effectiveDept && effectiveDept !== 'all' && s.departmentId !== effectiveDept) {
        return false;
      }

      // 2. Academic Session filter
      if (exportAcademicSession !== 'all') {
        const studentSession = s.currentSession || s.academicSession;
        if (studentSession && studentSession !== exportAcademicSession) {
          return false;
        }
      }

      // 3. Level filter
      if (exportLevel !== 'all') {
        const studentLevel = s.currentLevel || s.level;
        if (studentLevel !== Number(exportLevel)) {
          return false;
        }
      }

      // 4. Status filter
      if (exportStatus !== 'all') {
        const studentStatus = s.lifecycleStatus || s.status || 'active';
        if (studentStatus !== exportStatus) {
          return false;
        }
      }

      // 5. Semester filter (Cross-referenced against academic enrollments)
      if (exportSemester !== 'all') {
        const hasMatchingEnrollment = allAcademicEnrollments.some(e =>
          e.studentId === s.id &&
          (exportAcademicSession === 'all' || e.academicSession === exportAcademicSession) &&
          String(e.semester) === exportSemester
        );
        if (!hasMatchingEnrollment) {
          return false;
        }
      }

      return true;
    });
  }, [students, exportDept, exportAcademicSession, exportLevel, exportStatus, exportSemester, allAcademicEnrollments, user]);

  const handleExecuteExport = async () => {
    if (exportMatchingStudents.length === 0) {
      toast.warning('No student records match the selected export criteria');
      return;
    }

    setIsExporting(true);
    try {
      const csv = generateCSV(exportMatchingStudents, [
        { header: 'Matric Number', accessor: s => s.matricNumber },
        { header: 'Full Name', accessor: s => s.fullName },
        { header: 'Level', accessor: s => `${s.currentLevel || s.level}L` },
        { header: 'Department', accessor: s => s.departmentName },
        { header: 'Programme', accessor: s => s.currentProgramme || s.programme },
        { header: 'Academic Session', accessor: s => s.currentSession || s.academicSession || '—' },
        { header: 'Biometric Status', accessor: s => s.biometricStatus },
        { header: 'Enrolled Fingers', accessor: s => `${s.enrolledFingers}/10` },
        { header: 'Capability', accessor: s => s.captureCapability || 'None' },
        { header: 'Lifecycle Status', accessor: s => s.lifecycleStatus || s.status || 'active' },
      ]);
      const sessionSuffix = exportAcademicSession !== 'all' ? exportAcademicSession.replace('/', '-') : 'All_Sessions';
      downloadCSV(csv, `BCAMS_Students_Registry_${sessionSuffix}_${Date.now()}.csv`);
      toast.success(`Exported ${exportMatchingStudents.length} student records`);
      setIsExportOpen(false);
    } catch {
      toast.error('Failed to export student records');
    } finally {
      setIsExporting(false);
    }
  };

  const columns: DataTableColumn<Student>[] = [
    {
      key: 'name',
      header: 'Student',
      sortable: true,
      sortFn: (a, b) => a.fullName.localeCompare(b.fullName),
      render: (s) => (
        <div className="flex items-center gap-3 min-w-0 max-w-[260px]">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <p className="font-semibold text-foreground text-xs truncate" title={s.fullName}>
                {s.fullName}
              </p>
              {s.captureCapability === 'session_capture' && (
                <TooltipProvider delayDuration={200}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span title="Session Capturer">
                        <Badge
                          variant="outline"
                          className="text-[10px] bg-emerald-50 text-emerald-800 border-emerald-300 font-semibold px-1 py-0 cursor-help flex-shrink-0"
                        >
                          SC
                        </Badge>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side="top" className="text-xs">
                      Session Capturer
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              )}
            </div>
            <p className="text-xs text-muted-foreground font-mono truncate" title={s.matricNumber}>
              {s.matricNumber}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: 'department',
      header: 'Department & Faculty',
      sortable: true,
      sortFn: (a, b) => a.departmentName.localeCompare(b.departmentName),
      render: (s) => (
        <div className="min-w-0 max-w-[220px]">
          <p className="text-xs font-medium text-foreground truncate" title={s.departmentName}>
            {s.departmentName}
          </p>
          <p className="text-[11px] text-muted-foreground truncate" title={s.currentProgramme || s.programme}>
            {s.currentProgramme || s.programme}
          </p>
        </div>
      ),
    },
    {
      key: 'level',
      header: 'Standing',
      sortable: true,
      sortFn: (a, b) => (a.currentLevel || a.level) - (b.currentLevel || b.level),
      render: (s) => (
        <Badge variant="outline" className="font-mono text-xs flex-shrink-0">
          {s.currentLevel || s.level}L
        </Badge>
      ),
    },
    {
      key: 'status',
      header: 'Academic Status',
      render: (s) => {
        const stat = s.status || s.lifecycleStatus || 'active';
        return (
          <Badge
            variant={statusVariants[stat] || 'default'}
            className="capitalize text-xs font-medium flex-shrink-0"
          >
            {stat}
          </Badge>
        );
      },
    },
    {
      key: 'biometric',
      header: 'Biometric Status',
      render: (s) => (
        <div className="flex items-center gap-2">
          <span className="text-xs font-mono text-muted-foreground font-semibold flex-shrink-0">
            {s.enrolledFingers}/10
          </span>
        </div>
      ),
    },
    {
      key: 'enrollments',
      header: 'Term Enrollments',
      render: (s) => (
        <span className="text-xs font-mono text-muted-foreground flex-shrink-0">
          {s.courseEnrollments?.length || 0} courses
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (s) => (
        <div className="flex items-center gap-1 flex-shrink-0">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => handleOpenEdit(s)}
            className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground hover:bg-slate-100"
            title="Edit student details"
          >
            <Edit2 className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => handleOpenProgression(s)}
            className="h-7 w-7 p-0 text-blue-600 hover:text-blue-800 hover:bg-blue-50"
            title="Academic Progression"
          >
            <History className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => handleOpenCourseEnrol(s)}
            className="h-7 w-7 p-0 text-emerald-600 hover:text-emerald-800 hover:bg-emerald-50"
            title="Course Enrolment"
          >
            <BookOpen className="h-3.5 w-3.5" />
          </Button>
        </div>
      ),
    },
  ];

  if (isLoading && students.length === 0) {
    return <PageSkeleton />;
  }



  return (
    <div className="flex flex-col h-full overflow-hidden">
      <Header
        title="Student Registry"
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setIsExportOpen(true)} className="gap-2 text-xs">
              <Download className="h-3.5 w-3.5" />
              Export Students
            </Button>
            {canManageStudents(user) && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setIsImportModalOpen(true)}
                  className="gap-2 text-xs"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Bulk Import
                </Button>
                <Button
                  size="sm"
                  onClick={() => setIsRegisterModalOpen(true)}
                  className="gap-2 bg-primary hover:bg-primary-600 text-white text-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Register Student
                </Button>
              </>
            )}
          </div>
        }
      />

      <div className="flex-1 overflow-y-auto p-6 space-y-4">
        {/* Filter Toolbar */}
        <div className="bg-white border border-border rounded-lg p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm">
          <div className="flex flex-wrap items-center gap-3 flex-1">
            <div className="relative min-w-[220px]">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search by student name or matric..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8 text-xs h-9"
              />
            </div>

            <div className="w-[140px]">
              <Select value={levelFilter} onValueChange={setLevelFilter}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="Level" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Levels</SelectItem>
                  <SelectItem value="100">100 Level</SelectItem>
                  <SelectItem value="200">200 Level</SelectItem>
                  <SelectItem value="300">300 Level</SelectItem>
                  <SelectItem value="400">400 Level</SelectItem>
                  <SelectItem value="500">500 Level</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {user?.role === 'super_admin' && (
              <div className="w-[180px]">
                <Select value={deptFilter} onValueChange={setDeptFilter}>
                  <SelectTrigger className="h-9 text-xs">
                    <Building2 className="h-3.5 w-3.5 mr-1 text-muted-foreground" />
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
          </div>

          <div className="text-xs text-muted-foreground">
            Displaying <strong className="text-foreground">{filteredStudents.length}</strong> students
          </div>
        </div>

        {/* Table with Pagination */}
        <div className="bg-white border border-border rounded-lg shadow-sm">
          <DataTable
            columns={columns}
            data={filteredStudents}
            keyField="id"
            pageSize={25}
            emptyMessage="No student records match the active filter criteria."
          />
        </div>
      </div>

      {/* Manual Student Registration Dialog */}
      <PersonFormDialog
        open={isRegisterModalOpen}
        onOpenChange={setIsRegisterModalOpen}
        personType="student"
        departments={departments}
        onSubmitStudent={handleStudentCreated}
        onDepartmentCreated={(newDept) => setDepartments((prev) => [...prev, newDept])}
        currentUserRole={user?.role}
        currentUserDepartmentId={user?.departmentId}
      />

      {/* Enterprise Bulk Import Dialog with Validation & Preview */}
      {/* Bulk Import Dialog */}
      <BulkImportDialog
        open={isImportModalOpen}
        onOpenChange={setIsImportModalOpen}
        entityType="student"
        title="Bulk Import Students"
        description="Upload a CSV spreadsheet to register new students into institutional records."
        templateFilename="BCAMS_Student_Import_Template.csv"
        sampleCSV={SAMPLE_STUDENT_CSV}
        onPreview={(csvText) => api.previewStudentBulkImport(csvText)}
        onImport={async (validRecords) => {
          return await api.bulkImportStudents(validRecords);
        }}
        onSuccess={() => {
          loadData(true);
        }}
        existingData={{
          students,
          departments,
        }}
        userRole={user?.role}
        userDepartmentId={user?.departmentId}
        userDepartmentName={user?.departmentName}
      />

      {/* Edit Student Dialog */}
      <Dialog open={isEditModalOpen} onOpenChange={setIsEditModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base text-foreground">
              Edit Student Record
            </DialogTitle>
            <DialogDescription className="text-xs">
              Update student personal identity and institutional standing for {studentToEdit?.matricNumber}.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1">
              <label className="font-semibold text-foreground">Full Name</label>
              <Input
                value={editFullName}
                onChange={e => setEditFullName(e.target.value)}
                className="h-8 text-xs"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="font-semibold text-foreground">Contact Email</label>
                <Input
                  type="email"
                  value={editEmail}
                  onChange={e => setEditEmail(e.target.value)}
                  placeholder="student@uni.edu.ng"
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-foreground">Contact Phone</label>
                <Input
                  value={editPhone}
                  onChange={e => setEditPhone(e.target.value)}
                  placeholder="+234..."
                  className="h-8 text-xs"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-foreground">Academic Programme</label>
              <Input
                value={editProgramme}
                onChange={e => setEditProgramme(e.target.value)}
                placeholder="e.g. B.Sc. Computer Science"
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-foreground">Academic Lifecycle Status</label>
              <Select value={editStatus} onValueChange={setEditStatus}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active" className="text-xs">Active (In Good Standing)</SelectItem>
                  <SelectItem value="suspended" className="text-xs">Suspended</SelectItem>
                  <SelectItem value="graduated" className="text-xs">Graduated (Alumnus)</SelectItem>
                  <SelectItem value="withdrawn" className="text-xs">Withdrawn</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <DialogFooter className="pt-2">
            <Button variant="outline" size="sm" onClick={() => setIsEditModalOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={isUpdatingStudent || !editFullName.trim()}
              onClick={handleSaveEdit}
              className="bg-primary hover:bg-primary-600 text-white"
            >
              {isUpdatingStudent ? 'Saving...' : 'Save Changes'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Progression & Course Enrollment Dialog */}
      <Dialog open={isProgressionModalOpen} onOpenChange={setIsProgressionModalOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base text-foreground">
              Academic Progression & Course History
            </DialogTitle>
            <DialogDescription className="text-xs">
              Student: <strong>{studentForProgression?.fullName}</strong> ({studentForProgression?.matricNumber}) • {studentForProgression?.departmentName}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5 py-2 text-xs">
            {/* 1. Academic Progression History (Section 20 & 21) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-foreground text-xs uppercase tracking-wider flex items-center gap-1.5">
                  Academic Progression Sequence
                </h4>
                <Badge variant="outline" className="text-[10px] font-mono">
                  Current: {studentForProgression?.currentLevel || studentForProgression?.level}L
                </Badge>
              </div>

              {isLoadingEnrollments ? (
                <p className="text-xs text-muted-foreground py-2">Loading enrollment sequence...</p>
              ) : studentEnrollments.length > 0 ? (
                <div className="border border-border rounded-lg overflow-hidden bg-slate-50/50">
                  <div className="grid grid-cols-12 gap-2 px-3 py-2 bg-muted/50 border-b border-border text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    <span className="col-span-1">#</span>
                    <span className="col-span-4">Session</span>
                    <span className="col-span-2">Level</span>
                    <span className="col-span-3">Outcome</span>
                    <span className="col-span-2 text-right">Status</span>
                  </div>
                  <div className="divide-y divide-border">
                    {[...studentEnrollments]
                      .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0))
                      .map((ae, idx) => {
                        const seqNum = ae.sequence ?? idx + 1;
                        const sessionLabel = typeof ae.academicSession === 'object' && ae.academicSession !== null
                          ? (ae.academicSession as any).name
                          : (ae.academicSession ?? (ae as any).academicSessionName ?? 'Unknown Session');
                        const deptLabel = ae.departmentName || studentForProgression?.departmentName;
                        const progLabel = ae.programme || studentForProgression?.programme || studentForProgression?.currentProgramme;
                        const metaText = [progLabel, deptLabel].filter(Boolean).join(' • ');
                        const isActiveRow = ae.status === 'active' || ae.status === 'ACTIVE';
                        return (
                          <div key={ae.id} className="px-3 py-2.5 space-y-1">
                            <div className="grid grid-cols-12 gap-2 items-center">
                              <span className="col-span-1 font-mono text-[11px] font-semibold text-muted-foreground">
                                {seqNum}
                              </span>
                              <span className="col-span-4 font-bold font-mono text-foreground text-xs truncate">
                                {sessionLabel}
                              </span>
                              <div className="col-span-2">
                                <Badge variant="secondary" className="font-mono text-[10px]">{ae.level}L</Badge>
                              </div>
                              <div className="col-span-3">
                                {ae.outcome ? (
                                  <Badge variant="outline" className="font-mono text-[10px] uppercase">
                                    {ae.outcome}
                                  </Badge>
                                ) : (
                                  <span className="text-[11px] text-muted-foreground">—</span>
                                )}
                              </div>
                              <div className="col-span-2 flex justify-end">
                                <Badge
                                  variant={isActiveRow ? 'success' : 'outline'}
                                  className="text-[10px] uppercase font-mono"
                                >
                                  {ae.status}
                                </Badge>
                              </div>
                            </div>
                            {metaText && (
                              <p className="text-[11px] text-muted-foreground pl-7">{metaText}</p>
                            )}
                            {ae.remarks && (
                              <p className="text-[10px] text-muted-foreground italic pl-7">Remarks: {ae.remarks}</p>
                            )}
                          </div>
                        );
                      })}
                  </div>
                </div>
              ) : (
                <div className="p-3 border border-dashed rounded-lg text-center text-muted-foreground text-xs">
                  No historical academic enrollments found. Add a progression below.
                </div>
              )}
            </div>

            {/* 2. Add New Progression Form (Section 21) */}
            <div className="p-3.5 bg-blue-50/60 border border-blue-200/80 rounded-lg space-y-3">
              <h4 className="font-bold text-blue-950 text-xs">Record Academic Progression</h4>
              <p className="text-[11px] text-blue-800">
                Advances the student into a new academic session and level while strictly preserving historical academic records.
              </p>

              {/* Read-Only Progression Context */}
              <div className="grid grid-cols-4 gap-2 bg-white/80 p-2.5 rounded border border-blue-100">
                <div>
                  <span className="text-[10px] text-muted-foreground block uppercase tracking-wider font-semibold">From Session</span>
                  <span className="text-xs font-mono font-bold text-foreground">
                    {(() => {
                      const curr = studentEnrollments.find(e => e.status === 'active' || e.status === 'ACTIVE');
                      return curr
                        ? (typeof curr.academicSession === 'object' && curr.academicSession !== null
                            ? (curr.academicSession as any).name
                            : (curr.academicSession || studentForProgression?.currentSession || 'Unknown'))
                        : (studentForProgression?.currentSession || 'None');
                    })()}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-muted-foreground block uppercase tracking-wider font-semibold">From Level</span>
                  <span className="text-xs font-mono font-bold text-foreground">
                    {(() => {
                      const curr = studentEnrollments.find(e => e.status === 'active' || e.status === 'ACTIVE');
                      return curr?.level || studentForProgression?.currentLevel || studentForProgression?.level || 100;
                    })()}L
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-muted-foreground block uppercase tracking-wider font-semibold">To Session</span>
                  <span className="text-xs font-mono font-bold text-blue-700">
                    {academicSessions.find(s => s.isCurrent)?.name || 'No active session'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-muted-foreground block uppercase tracking-wider font-semibold">To Level</span>
                  <span className="text-xs font-mono font-bold text-blue-700">
                    {(() => {
                      const curr = studentEnrollments.find(e => e.status === 'active' || e.status === 'ACTIVE');
                      const fLvl = curr?.level || studentForProgression?.currentLevel || studentForProgression?.level || 100;
                      const sDept = departments.find(d => d.id === studentForProgression?.departmentId);
                      const finLvl = sDept?.finalLevel || 400;
                      if (progOutcome === 'promote') {
                        return fLvl >= finLvl ? 'Graduated' : `${fLvl + 100}L`;
                      } else if (progOutcome === 'repeat') {
                        return `${fLvl}L`;
                      }
                      return 'Graduated';
                    })()}
                  </span>
                </div>
              </div>

              {/* Interactive Inputs: Outcome & Optional Remarks Only */}
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="font-semibold text-blue-950 text-[11px]">Outcome</label>
                  <Select value={progOutcome} onValueChange={(val: any) => setProgOutcome(val)}>
                    <SelectTrigger className="h-8 text-xs bg-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="promote" className="text-xs">Promote (Next Level)</SelectItem>
                      <SelectItem value="repeat" className="text-xs">Repeat (Same Level)</SelectItem>
                      <SelectItem value="graduated" className="text-xs">Graduate (Final Level)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <label className="font-semibold text-blue-950 text-[11px]">Remarks (Optional)</label>
                  <Input
                    placeholder="e.g. Academic board approval"
                    value={progRemarks}
                    onChange={(e) => setProgRemarks(e.target.value)}
                    className="h-8 text-xs bg-white"
                  />
                </div>
              </div>

              {(() => {
                const curr = studentEnrollments.find(e => e.status === 'active' || e.status === 'ACTIVE');
                const toSess = academicSessions.find(s => s.isCurrent)?.name || '';
                const fromSess = curr
                  ? (typeof curr.academicSession === 'object' && curr.academicSession !== null
                      ? (curr.academicSession as any).name
                      : (curr.academicSession || studentForProgression?.currentSession))
                  : null;
                if (toSess && fromSess === toSess) {
                  return (
                    <p className="text-[11px] text-amber-700 font-medium">
                      Student is already enrolled in the active session ({toSess}).
                    </p>
                  );
                }
                return null;
              })()}

              <div className="flex justify-end pt-1">
                <Button
                  size="sm"
                  onClick={handleAddProgression}
                  disabled={
                    isAddingProgression ||
                    (() => {
                      const curr = studentEnrollments.find(e => e.status === 'active' || e.status === 'ACTIVE');
                      const toSess = academicSessions.find(s => s.isCurrent)?.name || '';
                      const fromSess = curr
                        ? (typeof curr.academicSession === 'object' && curr.academicSession !== null
                            ? (curr.academicSession as any).name
                            : (curr.academicSession || studentForProgression?.currentSession))
                        : null;
                      return !toSess || fromSess === toSess;
                    })()
                  }
                  className="bg-blue-700 hover:bg-blue-800 text-white text-xs h-7"
                >
                  {isAddingProgression ? 'Progressing...' : 'Record Progression'}
                </Button>
              </div>
            </div>
          </div>

          <DialogFooter className="pt-2 border-t border-border">
            <Button size="sm" onClick={() => setIsProgressionModalOpen(false)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Course Enrolment Modal (Section 3 & 4) */}
      <Dialog open={isCourseEnrolModalOpen} onOpenChange={setIsCourseEnrolModalOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base text-foreground">
              Course Enrolment
            </DialogTitle>
            <DialogDescription className="text-xs">
              Student: <strong>{studentForCourseEnrol?.fullName}</strong> ({studentForCourseEnrol?.matricNumber}) • {studentForCourseEnrol?.departmentName} • {studentForCourseEnrol?.currentLevel || studentForCourseEnrol?.level}L
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5 py-2 text-xs">
            {/* 1. Enrol in Course Offering */}
            <div className="p-3.5 bg-blue-50/60 border border-blue-200/80 rounded-lg space-y-3">
              <h4 className="font-bold text-blue-950 text-xs">Enrol in Active Course Offering</h4>
              <p className="text-[11px] text-blue-800">
                Select an active-session offering to enrol student. Student must have an active session enrollment.
              </p>

              <div className="space-y-2">
                <label className="font-semibold text-blue-950 text-[11px]">Active Session Course Offering</label>
                <Select value={selectedOfferingToEnrol} onValueChange={setSelectedOfferingToEnrol}>
                  <SelectTrigger className="h-8 text-xs bg-white">
                    <SelectValue placeholder="Select course offering..." />
                  </SelectTrigger>
                  <SelectContent>
                    {activeSessionOfferings.map(o => (
                      <SelectItem key={o.id} value={o.id} className="text-xs">
                        {o.courseCode} — {o.courseTitle} ({o.departmentName || 'Dept'}, {o.level ? `${o.level}L` : 'All Levels'}, Sem {o.semester})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Read-only offering details preview */}
              {selectedOfferingToEnrol && (() => {
                const off = activeSessionOfferings.find(o => o.id === selectedOfferingToEnrol);
                if (!off) return null;
                return (
                  <div className="grid grid-cols-4 gap-2 bg-white/80 p-2.5 rounded border border-blue-100 text-[11px]">
                    <div>
                      <span className="text-muted-foreground block text-[10px]">Course Code</span>
                      <span className="font-bold font-mono text-foreground">{off.courseCode}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block text-[10px]">Course Title</span>
                      <span className="font-medium text-foreground truncate block" title={off.courseTitle}>{off.courseTitle}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block text-[10px]">Standing Level</span>
                      <span className="font-mono text-foreground">{off.level ? `${off.level}L` : '—'}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block text-[10px]">Semester</span>
                      <span className="font-mono text-foreground">Semester {off.semester}</span>
                    </div>
                  </div>
                );
              })()}

              <div className="flex justify-end pt-1">
                <Button
                  size="sm"
                  onClick={handleEnrolStudentInCourse}
                  disabled={isEnrollingCourse || !selectedOfferingToEnrol}
                  className="bg-blue-700 hover:bg-blue-800 text-white text-xs h-7 gap-1"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {isEnrollingCourse ? 'Enrolling...' : 'Enrol Student'}
                </Button>
              </div>
            </div>

            {/* 2. Current Enrolled Courses */}
            <div className="space-y-2">
              <h4 className="font-bold text-foreground text-xs uppercase tracking-wider flex items-center justify-between">
                <span>Enrolled Courses ({studentEnrolledOfferings.length})</span>
              </h4>

              {isLoadingCourseEnrol ? (
                <p className="text-xs text-muted-foreground py-2">Loading enrolled courses...</p>
              ) : studentEnrolledOfferings.length > 0 ? (
                <div className="border border-border rounded-lg divide-y divide-border bg-slate-50/50">
                  {studentEnrolledOfferings.map((eo) => (
                    <div key={eo.id} className="p-3 flex items-center justify-between">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold font-mono text-foreground text-xs">{eo.courseCode}</span>
                          <span className="text-xs text-foreground font-medium">{eo.courseTitle}</span>
                          <Badge variant="outline" className="font-mono text-[10px]">
                            {eo.level ? `${eo.level}L` : '—'}
                          </Badge>
                          <Badge variant="secondary" className="font-mono text-[10px]">
                            Sem {eo.semester}
                          </Badge>
                          {eo.creditUnits && (
                            <span className="text-[10px] text-muted-foreground font-mono">{eo.creditUnits} CU</span>
                          )}
                        </div>
                        <p className="text-[11px] text-muted-foreground mt-0.5">{eo.departmentName} • {eo.academicSession}</p>
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleUnenrollStudentFromCourse(eo.id)}
                        className="h-7 w-7 p-0 text-red-600 hover:text-red-800 hover:bg-red-50"
                        title="Remove enrolment"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-3 border border-dashed rounded-lg text-center text-muted-foreground text-xs">
                  No courses enrolled for this student in the current session.
                </div>
              )}
            </div>
          </div>

          <DialogFooter className="pt-2 border-t border-border">
            <Button size="sm" onClick={() => setIsCourseEnrolModalOpen(false)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Configurable Export Modal */}
      <Dialog open={isExportOpen} onOpenChange={setIsExportOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              Export Student Registry
            </DialogTitle>
            <DialogDescription className="text-xs">
              Configure parameters to generate a CSV export of student records.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2 text-xs">
            {/* Academic Session & Semester */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-muted-foreground font-medium block mb-1">Academic Session</label>
                <Select value={exportAcademicSession} onValueChange={setExportAcademicSession}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Academic Session" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Sessions</SelectItem>
                    {academicSessions.map((s) => (
                      <SelectItem key={s.id} value={s.name}>
                        {s.name} {s.isCurrent ? '(Current)' : '(Historical)'}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-muted-foreground font-medium block mb-1">Semester</label>
                <Select value={exportSemester} onValueChange={setExportSemester}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Semester" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Semesters</SelectItem>
                    <SelectItem value="1">First Semester</SelectItem>
                    <SelectItem value="2">Second Semester</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Department: Super Admin Selectable; HOD Locked */}
            {user?.role === 'super_admin' && (
              <div>
                <label className="text-muted-foreground font-medium block mb-1">Department</label>
                <Select value={exportDept} onValueChange={setExportDept}>
                  <SelectTrigger className="h-9 text-xs">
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

            {user?.role === 'hod' && (
              <div>
                <label className="text-muted-foreground font-medium block mb-1">Department</label>
                <div className="flex items-center gap-2 h-9 px-3 border border-border rounded-md bg-muted/40 text-xs text-foreground font-medium">
                  <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>{user?.departmentName || 'Authorized Department'}</span>
                  <Badge variant="outline" className="ml-auto text-[10px] py-0 px-1 border-muted-foreground/30">
                    Department Locked
                  </Badge>
                </div>
              </div>
            )}

            {/* Level & Student Status */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-muted-foreground font-medium block mb-1">Standing Level</label>
                <Select value={exportLevel} onValueChange={setExportLevel}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="All Levels" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Levels</SelectItem>
                    <SelectItem value="100">100 Level</SelectItem>
                    <SelectItem value="200">200 Level</SelectItem>
                    <SelectItem value="300">300 Level</SelectItem>
                    <SelectItem value="400">400 Level</SelectItem>
                    <SelectItem value="500">500 Level</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-muted-foreground font-medium block mb-1">Student Status</label>
                <Select value={exportStatus} onValueChange={setExportStatus}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="All Statuses" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Statuses</SelectItem>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="inactive">Inactive</SelectItem>
                    <SelectItem value="suspended">Suspended</SelectItem>
                    <SelectItem value="graduated">Graduated</SelectItem>
                    <SelectItem value="withdrawn">Withdrawn</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Summary Box */}
            <div className="bg-muted/50 p-3 rounded-md text-xs space-y-1">
              <p className="font-semibold text-foreground">Export Summary</p>
              <p className="text-muted-foreground">
                Matches {exportMatchingStudents.length} student record{exportMatchingStudents.length === 1 ? '' : 's'} ready for download.
              </p>
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" size="sm" onClick={() => setIsExportOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" onClick={handleExecuteExport} disabled={isExporting} className="gap-1.5">
              <Download className="h-3.5 w-3.5" />
              {isExporting ? 'Generating...' : 'Download CSV'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
