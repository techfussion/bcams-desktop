/**
 * Person Registration Form Dialog
*/
import React, { useState, useEffect } from 'react';
import { z } from 'zod';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/api';
import { useAuthStore } from '@/stores/auth-store';
import { useAcademicSessionStore } from '@/stores/academic-session-store';
import {
  ALLOWED_FINAL_LEVEL_OPTIONS,
  computeDepartmentLevels,
  getDepartmentLevels,
} from '@/lib/department-levels';
import { Loader2, Plus } from 'lucide-react';
import type { Department, Student, Lecturer, Staff } from '@/types';

export const TITLE_PREFIX_REGEX = /^(Prof\.?|Professor|Dr\.?|Doctor|Engr\.?|Engineer|Arch\.?|Architect|Barr\.?|Barrister|Pharm\.?|Pharmacist|Mr\.?|Mrs\.?|Ms\.?|Miss|Rev\.?|Reverend|Pastor|Chief)\s+/i;

export function stripTitlePrefix(fullName?: string | null): { cleanName: string; extractedTitle?: string } {
  if (!fullName || !fullName.trim()) return { cleanName: '' };
  const trimmed = fullName.trim();
  const match = trimmed.match(TITLE_PREFIX_REGEX);
  if (match) {
    return {
      cleanName: trimmed.slice(match[0].length).trim(),
      extractedTitle: match[1].trim(),
    };
  }
  return { cleanName: trimmed };
}

export function parseNameTokens(name: string): {
  firstName: string;
  middleName?: string;
  lastName: string;
  title?: string;
} {
  const { cleanName, extractedTitle } = stripTitlePrefix(name);
  const parts = cleanName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: '', middleName: undefined, lastName: '', title: extractedTitle };
  if (parts.length === 1) return { firstName: parts[0], middleName: undefined, lastName: parts[0], title: extractedTitle };
  if (parts.length === 2) return { firstName: parts[0], middleName: undefined, lastName: parts[1], title: extractedTitle };
  return {
    firstName: parts[0],
    middleName: parts.slice(1, -1).join(' '),
    lastName: parts[parts.length - 1],
    title: extractedTitle,
  };
}

const studentSchema = z.object({
  fullName: z.string().min(3, 'Full name must be at least 3 characters'),
  matricNumber: z
    .string()
    .min(5, 'Matric number is required')
    .regex(/^[A-Z0-9\/\-]+$/i, 'Invalid matric number format (e.g. FCP/CSC/21/1001)'),
  email: z.string().email('Please enter a valid institutional email address').optional().or(z.literal('')),
  phone: z.string().optional(),
  departmentId: z.string().min(1, 'Please select a department'),
  programme: z.string().min(2, 'Degree programme is required'),
  level: z.number().int().min(100).max(900),
});

const staffSchema = z.object({
  fullName: z.string().min(3, 'Full name must be at least 3 characters'),
  staffNumber: z
    .string()
    .min(3, 'Staff identification number is required')
    .regex(/^[A-Z0-9\/\-]+$/i, 'Invalid staff number format (e.g. STF-CS-001)'),
  email: z.string().email('Please enter a valid institutional email address').optional().or(z.literal('')),
  phone: z.string().optional(),
  departmentId: z.string().min(1, 'Please select a department'),
  designation: z.string().min(2, 'Designation / Rank is required'),
});

type PersonType = 'student' | 'lecturer' | 'staff';

interface PersonFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  personType: PersonType;
  departments: Department[];
  onSubmitStudent?: (student: Student) => void | Promise<void>;
  onSubmitLecturer?: (lecturer: Lecturer) => void | Promise<void>;
  onSubmitStaff?: (staff: Staff) => void | Promise<void>;
  onDepartmentCreated?: (dept: Department) => void;
  currentUserRole?: string;
  currentUserDepartmentId?: string;
}

export function PersonFormDialog({
  open,
  onOpenChange,
  personType,
  departments,
  onSubmitStudent,
  onSubmitLecturer,
  onSubmitStaff,
  onDepartmentCreated,
  currentUserRole,
  currentUserDepartmentId,
}: PersonFormDialogProps) {
  const authUser = useAuthStore((s) => s.user);
  const effectiveRole = (currentUserRole || authUser?.role || '').toLowerCase();
  const isSuperAdmin = effectiveRole === 'super_admin' || effectiveRole === 'super_administrator' || !effectiveRole;
  const isHod = effectiveRole === 'hod';
  const hodDeptId = currentUserDepartmentId || authUser?.departmentId;

  const [deptList, setDeptList] = useState<Department[]>(departments);
  const [fullName, setFullName] = useState('');
  const [identifier, setIdentifier] = useState(''); // matricNumber or staffNumber
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [departmentId, setDepartmentId] = useState(
    isHod && hodDeptId ? hodDeptId : departments[0]?.id || ''
  );
  const [programme, setProgramme] = useState('');
  const initialStudentDept = departments.find((d) => d.id === (isHod && hodDeptId ? hodDeptId : departments[0]?.id || ''));
  const initialDeptLevels = getDepartmentLevels(initialStudentDept);
  const [level, setLevel] = useState<number>(
    initialDeptLevels.includes(300) ? 300 : (initialDeptLevels[0] ?? 0),
  );
  const [designation, setDesignation] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Inline department creation state (Super Admin only, Section 3.2)
  const [isAddDeptOpen, setIsAddDeptOpen] = useState(false);
  const [newDeptName, setNewDeptName] = useState('');
  const [newDeptCode, setNewDeptCode] = useState('');
  const [newDeptFaculty, setNewDeptFaculty] = useState('');
  const [newDeptFinalLevel, setNewDeptFinalLevel] = useState('');
  const [isCreatingDept, setIsCreatingDept] = useState(false);
  const [deptCreationError, setDeptCreationError] = useState<string | null>(null);

  const selectedDeptObj = deptList.find((d) => d.id === departmentId);
  const selectedDeptLevels = getDepartmentLevels(selectedDeptObj);

  useEffect(() => {
    setDeptList(departments);
    if (isHod && hodDeptId) {
      setDepartmentId(hodDeptId);
    } else if (!departmentId && departments.length > 0) {
      setDepartmentId(departments[0].id);
    }
  }, [departments, isHod, hodDeptId]);

  useEffect(() => {
    if (personType !== 'student') return;
    if (selectedDeptLevels.length === 0) {
      setLevel(0);
    } else if (!selectedDeptLevels.includes(level)) {
      setLevel(selectedDeptLevels.includes(300) ? 300 : selectedDeptLevels[0]);
    }
  }, [personType, departmentId, selectedDeptLevels.join(',')]);

  const resetForm = () => {
    setFullName('');
    setIdentifier('');
    setEmail('');
    setPhone('');
    setProgramme('');
    setDesignation('');
    setErrors({});
  };

  const handleCreateInlineDept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDeptName.trim()) {
      setDeptCreationError('Department name is required');
      return;
    }
    if (!newDeptCode.trim()) {
      setDeptCreationError('Department code is required');
      return;
    }
    if (!newDeptFinalLevel) {
      setDeptCreationError('Department final level is required');
      return;
    }
    const parsedFinalLevel = Number(newDeptFinalLevel);
    const derivedLevels = computeDepartmentLevels(parsedFinalLevel);
    if (derivedLevels.length === 0) {
      setDeptCreationError('Department final level must be between 100 and 900 in steps of 100');
      return;
    }

    setIsCreatingDept(true);
    setDeptCreationError(null);
    try {
      const created = await api.createDepartment({
        name: newDeptName.trim(),
        code: newDeptCode.trim().toUpperCase(),
        faculty: newDeptFaculty.trim() || undefined,
        finalLevel: parsedFinalLevel,
        levels: derivedLevels,
      });

      setDeptList((prev) => [...prev, created]);
      setDepartmentId(created.id);
      onDepartmentCreated?.(created);
      setIsAddDeptOpen(false);
      setNewDeptName('');
      setNewDeptCode('');
      setNewDeptFaculty('');
      setNewDeptFinalLevel('');
    } catch (err: any) {
      setDeptCreationError(err?.message || 'Failed to create department');
    } finally {
      setIsCreatingDept(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    setIsSubmitting(true);

    try {
      const dept = deptList.find((d) => d.id === departmentId);
      const departmentName = dept ? dept.name : 'Computer Science';

      if (personType === 'student') {
        if (dept && selectedDeptLevels.length === 0) {
          setErrors({
            level: `Department '${dept.name}' has no levels configured. Configure levels in Academia > Departments.`,
          });
          return;
        }

        const validated = studentSchema.parse({
          fullName,
          matricNumber: identifier,
          email,
          phone: phone || undefined,
          departmentId,
          programme: programme || `${departmentName}`,
          level,
        });

        if (dept && !selectedDeptLevels.includes(validated.level)) {
          setErrors({
            level: `Level ${validated.level} is not allowed for ${dept.name} (${selectedDeptLevels.join(', ')}).`,
          });
          return;
        }

        const now = new Date().toISOString();
        const activeSessionName = useAcademicSessionStore.getState().activeSession?.name || '2025/2026';
        const nameParts = parseNameTokens(validated.fullName);
        const newStudent: Student = {
          id: `stu-${Date.now().toString().slice(-4)}`,
          fullName: validated.fullName,
          firstName: nameParts.firstName,
          middleName: nameParts.middleName,
          lastName: nameParts.lastName,
          specializations: ['student'],
          matricNumber: validated.matricNumber.toUpperCase(),
          email: validated.email || undefined,
          contactEmail: validated.email || undefined,
          phone: validated.phone || undefined,
          contactPhone: validated.phone || undefined,
          departmentId: validated.departmentId,
          departmentName,
          programme: validated.programme,
          level: validated.level,
          currentLevel: validated.level,
          currentProgramme: validated.programme,
          currentSession: activeSessionName,
          lifecycleStatus: 'active',
          biometricStatus: 'not_enrolled',
          enrolledFingers: 0,
          status: 'active',
          academicSession: activeSessionName,
          courseEnrollments: [],
          createdAt: now,
          updatedAt: now,
        };

        if (onSubmitStudent) {
          await onSubmitStudent(newStudent);
        }
      } else if (personType === 'lecturer') {
        const validated = staffSchema.parse({
          fullName,
          staffNumber: identifier,
          email,
          phone: phone || undefined,
          departmentId,
          designation: designation || 'Senior Lecturer',
        });

        const now = new Date().toISOString();
        const nameParts = parseNameTokens(validated.fullName);
        const newLecturer: Lecturer = {
          id: `lec-${Date.now().toString().slice(-4)}`,
          fullName: validated.fullName,
          firstName: nameParts.firstName,
          middleName: nameParts.middleName,
          lastName: nameParts.lastName,
          specializations: ['lecturer'],
          staffId: validated.staffNumber.toUpperCase(),
          staffNumber: validated.staffNumber.toUpperCase(),
          staffPersonId: `stf-linked-${Date.now().toString().slice(-4)}`,
          designation: validated.designation,
          title: nameParts.title || validated.designation || 'Lecturer',
          email: validated.email || undefined,
          contactEmail: validated.email || undefined,
          phone: validated.phone || undefined,
          contactPhone: validated.phone || undefined,
          departmentId: validated.departmentId,
          departmentName,
          biometricStatus: 'not_enrolled',
          enrolledFingers: 0,
          assignedCourses: [],
          createdAt: now,
          updatedAt: now,
        };

        if (onSubmitLecturer) {
          await onSubmitLecturer(newLecturer);
        }
      } else {
        const validated = staffSchema.parse({
          fullName,
          staffNumber: identifier,
          email,
          phone: phone || undefined,
          departmentId,
          designation: designation || 'Administrative Officer',
        });

        const now = new Date().toISOString();
        const nameParts = parseNameTokens(validated.fullName);
        const newStaff: Staff = {
          id: `stf-${Date.now().toString().slice(-4)}`,
          fullName: validated.fullName,
          firstName: nameParts.firstName,
          middleName: nameParts.middleName,
          lastName: nameParts.lastName,
          specializations: ['staff'],
          staffId: validated.staffNumber.toUpperCase(),
          staffNumber: validated.staffNumber.toUpperCase(),
          designation: validated.designation,
          staffType: 'non_academic',
          isLecturer: false,
          email: validated.email || undefined,
          contactEmail: validated.email || undefined,
          phone: validated.phone || undefined,
          contactPhone: validated.phone || undefined,
          departmentId: validated.departmentId,
          departmentName,
          biometricStatus: 'not_enrolled',
          enrolledFingers: 0,
          createdAt: now,
          updatedAt: now,
        };

        if (onSubmitStaff) {
          await onSubmitStaff(newStaff);
        }
      }

      resetForm();
      onOpenChange(false);
    } catch (err: any) {
      if (err instanceof z.ZodError) {
        const fieldErrors: Record<string, string> = {};
        err.errors.forEach((e) => {
          if (e.path[0]) {
            fieldErrors[String(e.path[0])] = e.message;
          }
        });
        setErrors(fieldErrors);
      } else {
        setErrors({ general: err?.message || 'Failed to complete registration' });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const titles = {
    student: 'Register New Student',
    lecturer: 'Register New Lecturer',
    staff: 'Register Non-Academic Staff',
  };

  const descriptions = {
    student: 'Enroll an undergraduate or postgraduate student into academic registries.',
    lecturer: 'Onboard academic personnel for course assignments and session authorizations.',
    staff: 'Register administrative or support staff for attendance tracking.',
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-[520px]">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <div className="flex items-center gap-2">
              <div>
                <DialogTitle>{titles[personType]}</DialogTitle>
                <DialogDescription className="text-xs">
                  {descriptions[personType]}
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="space-y-4 py-4 text-xs">
            {/* Full Name */}
            <div>
              <label className="font-medium text-foreground block mb-1">
                Full Name *
              </label>
              <Input
                placeholder="e.g. Adebayo Babatunde"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className={errors.fullName ? 'border-destructive' : ''}
              />
              {errors.fullName && (
                <p className="text-destructive text-[11px] mt-1 flex items-center gap-1">
                  {errors.fullName}
                </p>
              )}
            </div>

            {/* Identifier & Email Row */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="font-medium text-foreground block mb-1">
                  {personType === 'student' ? 'Matric Number *' : 'Staff ID Number *'}
                </label>
                <Input
                  placeholder={
                    personType === 'student'
                      ? 'FCP/CSC/21/1089'
                      : 'STF-CS-042'
                  }
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  className={
                    (personType === 'student' ? errors.matricNumber : errors.staffNumber)
                      ? 'border-destructive'
                      : ''
                  }
                />
                {(personType === 'student' ? errors.matricNumber : errors.staffNumber) && (
                  <p className="text-destructive text-[11px] mt-1 flex items-center gap-1">
                    {personType === 'student' ? errors.matricNumber : errors.staffNumber}
                  </p>
                )}
              </div>

              <div>
                <label className="font-medium text-foreground block mb-1">
                  Institutional Email
                </label>
                <Input
                  type="email"
                  placeholder="name@university.edu.ng"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={errors.email ? 'border-destructive' : ''}
                />
                {errors.email && (
                  <p className="text-destructive text-[11px] mt-1 flex items-center gap-1">
                    {errors.email}
                  </p>
                )}
              </div>
            </div>

            {/* Department */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-medium text-foreground block">
                  Department *
                </label>
                {isSuperAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setDeptCreationError(null);
                      setIsAddDeptOpen(true);
                    }}
                    className="text-[11px] text-primary hover:underline font-medium flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Create Department</span>
                  </button>
                )}
              </div>
              <Select
                value={departmentId}
                onValueChange={setDepartmentId}
                disabled={isHod && Boolean(hodDeptId)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select Department" />
                </SelectTrigger>
                <SelectContent>
                  {deptList.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name} ({d.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Student-specific: Programme & Level */}
            {personType === 'student' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-medium text-foreground block mb-1">
                    Degree Programme
                  </label>
                  <Input
                    placeholder="B.Sc. Computer Science"
                    value={programme}
                    onChange={(e) => setProgramme(e.target.value)}
                  />
                </div>
                <div>
                  <label className="font-medium text-foreground block mb-1">
                    Academic Level
                  </label>
                  <Select
                    value={level ? String(level) : ''}
                    onValueChange={(v) => setLevel(Number(v))}
                    disabled={selectedDeptLevels.length === 0}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder={selectedDeptLevels.length === 0 ? 'Levels not configured' : 'Select level'} />
                    </SelectTrigger>
                    <SelectContent>
                      {selectedDeptLevels.map((lvl) => (
                        <SelectItem key={lvl} value={String(lvl)}>
                          {lvl} Level
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {errors.level && (
                    <p className="text-destructive text-[11px] mt-1">{errors.level}</p>
                  )}
                  {!errors.level && selectedDeptObj && selectedDeptLevels.length === 0 && (
                    <p className="text-amber-700 text-[11px] mt-1">
                      Selected department has no configured levels.
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Staff/Lecturer-specific: Designation */}
            {personType !== 'student' && (
              <div>
                <label className="font-medium text-foreground block mb-1">
                  Designation / Academic Rank *
                </label>
                <Input
                  placeholder={
                    personType === 'lecturer'
                      ? 'e.g. Senior Lecturer / Associate Professor'
                      : 'e.g. Higher Executive Officer'
                  }
                  value={designation}
                  onChange={(e) => setDesignation(e.target.value)}
                  className={errors.designation ? 'border-destructive' : ''}
                />
                {errors.designation && (
                  <p className="text-destructive text-[11px] mt-1 flex items-center gap-1">
                    {errors.designation}
                  </p>
                )}
              </div>
            )}
          </div>

          {errors.general && (
            <div className="p-2.5 mb-3 bg-destructive/10 border border-destructive/20 rounded text-destructive text-xs">
              {errors.general}
            </div>
          )}

          <DialogFooter className="mt-4">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={isSubmitting}>
              {isSubmitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                  <span>Registering...</span>
                </>
              ) : (
                'Register Person'
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    {/* Inline Department Creation Sub-Dialog (Super Admin Only) */}
    <Dialog open={isAddDeptOpen} onOpenChange={setIsAddDeptOpen}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={handleCreateInlineDept}>
          <DialogHeader>
            <DialogTitle className="text-base text-foreground">Create Department</DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Establish a new department. It will automatically be selected for this staff member without losing form details.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-3 text-xs">
            {deptCreationError && (
              <div className="p-2.5 bg-destructive/10 border border-destructive/20 rounded text-destructive text-xs">
                {deptCreationError}
              </div>
            )}

            <div>
              <label className="font-medium text-foreground block mb-1">
                Department Name *
              </label>
              <Input
                placeholder="e.g. Mechanical Engineering"
                value={newDeptName}
                onChange={(e) => setNewDeptName(e.target.value)}
                autoFocus
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="font-medium text-foreground block mb-1">
                  Department Code *
                </label>
                <Input
                  placeholder="e.g. MEE"
                  value={newDeptCode}
                  onChange={(e) => setNewDeptCode(e.target.value.toUpperCase())}
                />
              </div>
              <div>
                <label className="font-medium text-foreground block mb-1">
                  Faculty / College
                </label>
                <Input
                  placeholder="e.g. Engineering"
                  value={newDeptFaculty}
                  onChange={(e) => setNewDeptFaculty(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label className="font-medium text-foreground block mb-1">
                Final Graduation Level *
              </label>
              <Select
                value={newDeptFinalLevel}
                onValueChange={(v) => {
                  setNewDeptFinalLevel(v);
                  if (deptCreationError) setDeptCreationError(null);
                }}
              >
                <SelectTrigger data-testid="inline-dept-final-level-trigger">
                  <SelectValue placeholder="Select final level (100L – 900L)" />
                </SelectTrigger>
                <SelectContent>
                  {ALLOWED_FINAL_LEVEL_OPTIONS.map((lvl) => (
                    <SelectItem key={lvl} value={String(lvl)}>
                      {lvl} Level (100L – {lvl}L)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <DialogFooter className="mt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsAddDeptOpen(false)}
              disabled={isCreatingDept}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={isCreatingDept}>
              {isCreatingDept ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                  <span>Creating...</span>
                </>
              ) : (
                'Create Department'
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </>
  );
}
