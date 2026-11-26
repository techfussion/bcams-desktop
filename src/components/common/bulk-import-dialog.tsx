import React, { useState, useMemo, useRef } from 'react';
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
import {
  Upload,
  Download,
  AlertTriangle,
  CheckCircle2,
  Search,
  Loader2,
  Info,
  FileText,
} from 'lucide-react';
import { downloadCSV } from '@/domain';
import { getDepartmentLevels } from '@/lib/department-levels';
import { useToast } from '@/hooks';
import type { Student, Staff, Lecturer, Department, Course } from '@/types';

export type ImportEntityType = 'student' | 'staff' | 'lecturer' | 'course';

export type RowStatus =
  | 'valid_new'
  | 'valid_update'
  | 'valid_link'
  | 'duplicate_file'
  | 'duplicate_db'
  | 'error';

export interface ParsedImportRow {
  rowNumber: number;
  identifier: string;
  name: string;
  detail: string;
  status: RowStatus;
  statusLabel: string;
  reason?: string;
  payload: any;
}

export interface ImportSummaryData {
  importedCount: number;
  skippedCount: number;
  failedCount: number;
  updatedEnrollments?: number;
  errors: Array<{ row?: number; identifier?: string; reason: string }>;
  skippedRows: Array<{ rowNumber: number; identifier: string; reason?: string }>;
}

export const COLUMN_GUIDANCE: Record<ImportEntityType, { required: string[]; optional: string[]; description: string }> = {
  course: {
    required: ['Course Code', 'Course Title', 'Level (100-900)', 'Semester (1 or 2)'],
    optional: ['Credit Units', 'Department Code', 'General Course (true/false)'],
    description: 'Course codes must be unique across the curriculum. Level and semester are required to establish the course offering for the active academic session. Department must exist in the institutional registry or course must be marked General.',
  },
  student: {
    required: ['Matriculation Number', 'Full Name'],
    optional: ['Level (100-900)', 'Department Code', 'Programme', 'Email', 'Phone'],
    description: 'Matriculation numbers must be unique. Active academic session is resolved authoritatively by the backend.',
  },
  staff: {
    required: ['Staff ID', 'Full Name'],
    optional: ['Designation', 'Staff Classification (academic/non_academic)', 'Department Code', 'Email Address', 'Phone Number'],
    description: 'Staff IDs must be unique across institutional records. Biometric enrollment must be conducted at physical capture stations.',
  },
  lecturer: {
    required: ['Staff ID', 'Full Name'],
    optional: ['Designation', 'Department Code', 'Email Address', 'Phone Number'],
    description: 'Staff IDs must be unique. If the Staff ID matches an existing staff member, their institutional profile is linked to lecturer duties in the specified department.',
  },
};

export const IMPORT_FIELD_DEFINITIONS: Record<string, { key: string; label: string; aliases: string[] }> = {
  matricNumber: {
    key: 'matricNumber',
    label: 'Matriculation Number',
    aliases: ['matriculation number', 'matric number', 'matricno', 'matric_number', 'matric', 'student id', 'student_id', 'studentid', 'student no', 'student_no'],
  },
  staffId: {
    key: 'staffId',
    label: 'Staff ID',
    aliases: ['staff id', 'staffid', 'staff_id', 'staff number', 'staffnumber', 'staff_number', 'lecturer id', 'lecturer_id'],
  },
  fullName: {
    key: 'fullName',
    label: 'Full Name',
    aliases: ['full name', 'fullname', 'full_name', 'name', 'student name', 'student_name', 'staff name', 'staff_name', 'lecturer name', 'lecturer_name'],
  },
  firstName: {
    key: 'firstName',
    label: 'First Name',
    aliases: ['first name', 'firstname', 'first_name'],
  },
  middleName: {
    key: 'middleName',
    label: 'Middle Name',
    aliases: ['middle name', 'middlename', 'middle_name'],
  },
  lastName: {
    key: 'lastName',
    label: 'Last Name',
    aliases: ['last name', 'lastname', 'last_name', 'surname'],
  },
  level: {
    key: 'level',
    label: 'Level',
    aliases: ['level', 'lvl', 'class level', 'student level', 'course level'],
  },
  department: {
    key: 'department',
    label: 'Department Code',
    aliases: ['department code', 'departmentcode', 'dept_code', 'department', 'dept', 'dept code', 'department_id', 'departmentid'],
  },
  programme: {
    key: 'programme',
    label: 'Programme',
    aliases: ['programme', 'program', 'degree', 'course of study'],
  },
  academicSession: {
    key: 'academicSession',
    label: 'Academic Session',
    aliases: ['academic session', 'academicsession', 'academic_session', 'session'],
  },
  semester: {
    key: 'semester',
    label: 'Semester',
    aliases: ['semester', 'sem', 'term'],
  },
  email: {
    key: 'email',
    label: 'Email Address',
    aliases: ['email address', 'emailaddress', 'email_address', 'email', 'contact email', 'contactemail', 'contact_email', 'e-mail'],
  },
  phone: {
    key: 'phone',
    label: 'Phone Number',
    aliases: ['phone number', 'phonenumber', 'phone_number', 'phone', 'contact phone', 'contactphone', 'contact_phone', 'mobile', 'telephone'],
  },
  designation: {
    key: 'designation',
    label: 'Designation',
    aliases: ['designation', 'job title', 'job_title', 'academic rank', 'rank'],
  },
  staffType: {
    key: 'staffType',
    label: 'Staff Classification',
    aliases: ['staff classification', 'staff classification (academic/non_academic)', 'staff type', 'stafftype', 'staff_type', 'classification'],
  },
  code: {
    key: 'code',
    label: 'Course Code',
    aliases: ['course code', 'coursecode', 'course_code', 'code'],
  },
  title: {
    key: 'title',
    label: 'Course Title',
    aliases: ['course title', 'coursetitle', 'course_title', 'title'],
  },
  creditUnits: {
    key: 'creditUnits',
    label: 'Credit Units',
    aliases: ['credit units', 'creditunits', 'credit_units', 'units', 'cu'],
  },
  isGeneral: {
    key: 'isGeneral',
    label: 'General Course',
    aliases: ['general course', 'general', 'is general', 'isgeneral', 'is_general', 'gst'],
  },
};

export function resolveCanonicalField(header: string): string | null {
  const norm = header.toLowerCase().trim().replace(/['"]/g, '').replace(/[-_]/g, ' ').replace(/\s+/g, ' ');
  const normNoSpace = norm.replace(/\s+/g, '');

  for (const [key, def] of Object.entries(IMPORT_FIELD_DEFINITIONS)) {
    for (const alias of def.aliases) {
      const aliasNorm = alias.toLowerCase().replace(/[-_]/g, ' ').replace(/\s+/g, ' ');
      const aliasNoSpace = aliasNorm.replace(/\s+/g, '');
      if (norm === aliasNorm || normNoSpace === aliasNoSpace) {
        return key;
      }
    }
  }
  return null;
}

export interface BulkImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entityType: ImportEntityType;
  title: string;
  description: string;
  templateFilename: string;
  sampleCSV: string;
  onImport: (validRecords: any[]) => Promise<{ importedCount: number; updatedEnrollments?: number; errors: any[]; skippedCount?: number; skippedRows?: any[] }>;
  onPreview?: (csvText: string) => Promise<{
    totalRows: number;
    validCount: number;
    errorCount: number;
    errors: Array<{ row: number; matricNumber?: string; code?: string; staffNumber?: string; reason: string }>;
    preview: Array<Record<string, any>>;
  }>;
  onSuccess: () => void;
  existingData: {
    students?: Student[];
    staff?: Staff[];
    lecturers?: Lecturer[];
    departments?: Department[];
    courses?: Course[];
  };
  userRole?: string;
  userDepartmentId?: string;
  userDepartmentName?: string;
}

function parseCSVLine(text: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (inQuotes && text[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (c === ',' && !inQuotes) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += c;
    }
  }
  result.push(cur.trim());
  return result;
}

// ---------------------------------------------------------------------------
// UI-only helpers (no import logic)
// ---------------------------------------------------------------------------

type TileTone = 'good' | 'neutral' | 'bad';

const TILE_NUMBER_TONE: Record<TileTone, string> = {
  good: 'text-primary',
  neutral: 'text-slate-700',
  bad: 'text-rose-700',
};

function StatTile({ label, value, tone }: { label: string; value: number; tone: TileTone }) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg p-3 text-center">
      <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">{label}</p>
      <p className={`text-2xl font-bold mt-0.5 ${TILE_NUMBER_TONE[tone]}`}>{value}</p>
    </div>
  );
}

export function BulkImportDialog({
  open,
  onOpenChange,
  entityType,
  title,
  description,
  templateFilename,
  sampleCSV,
  onImport,
  onPreview,
  onSuccess,
  existingData,
  userRole,
  userDepartmentId,
  userDepartmentName,
}: BulkImportDialogProps) {
  const toast = useToast();
  const [fileName, setFileName] = useState('');
  const [previewRows, setPreviewRows] = useState<ParsedImportRow[]>([]);
  const [isParsing, setIsParsing] = useState(false);
  const [isExecuting, setIsExecuting] = useState(false);
  const [securityViolation, setSecurityViolation] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [importSummary, setImportSummary] = useState<ImportSummaryData | null>(null);
  const [filterTab, setFilterTab] = useState<'all' | 'valid' | 'duplicates' | 'errors'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleReset = () => {
    setFileName('');
    setPreviewRows([]);
    setIsParsing(false);
    setIsExecuting(false);
    setSecurityViolation(null);
    setFileError(null);
    setImportSummary(null);
    setFilterTab('all');
    setSearchQuery('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleDownloadTemplate = () => {
    downloadCSV(sampleCSV, templateFilename);
    toast.success(`Downloaded template: ${templateFilename}`);
  };

  const handleProcessFile = (file: File) => {
    if (!file) return;

    // Validate file extension/type
    const isCsv =
      file.name.toLowerCase().endsWith('.csv') ||
      file.type === 'text/csv' ||
      file.type === 'application/vnd.ms-excel';
    if (!isCsv) {
      setFileError('Invalid file type. Please select a valid .csv spreadsheet.');
      toast.error('Invalid file type: Please select a valid CSV spreadsheet.');
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      return;
    }

    setFileName(file.name);
    setIsParsing(true);
    setSecurityViolation(null);
    setFileError(null);
    setImportSummary(null);

    const reader = new FileReader();
    reader.onload = async (event) => {
      const text = event.target?.result as string;
      try {
        await parseAndValidate(text);
      } finally {
        setIsParsing(false);
      }
    };
    reader.onerror = () => {
      setFileError('Failed to read the selected file. Please ensure it is a valid CSV spreadsheet.');
      toast.error('Failed to read selected file');
      setIsParsing(false);
    };
    reader.readAsText(file);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    handleProcessFile(file);
    e.target.value = '';
  };

  const parseAndValidate = async (csvText: string) => {
    setFileError(null);
    setSecurityViolation(null);

    const rawLines = csvText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (rawLines.length < 2) {
      setFileError('The uploaded CSV file is empty or missing data rows.');
      toast.error('The uploaded CSV file is empty or missing data rows');
      setPreviewRows([]);
      return;
    }

    const headerLine = rawLines[0];
    const rawHeaders = parseCSVLine(headerLine);
    const headers = rawHeaders.map(h => h.toLowerCase().replace(/['"]/g, ''));

    // Critical Security Rule: Reject any attempt to upload raw biometric templates in CSV (Section 15)
    const biometricHeaderPatterns = ['biometric', 'template', 'fingerprint', 'minutiae', 'fmd', 'iso_template'];
    const forbiddenHeader = headers.find(h => biometricHeaderPatterns.some(p => h.includes(p)));
    if (forbiddenHeader) {
      const violationMsg = `Security Violation: Column "${forbiddenHeader}" contains biometric template references. Raw biometric templates are strictly prohibited in spreadsheet imports. Biometric enrollment must be conducted at trusted biometric capture stations.`;
      setSecurityViolation(violationMsg);
      setPreviewRows([]);
      toast.error('Security Violation: Raw biometric templates prohibited in imports');
      return;
    }

    // Header index lookups with alias mapping and ambiguous column detection
    const fieldColumnMap = new Map<string, { index: number; header: string }[]>();

    headers.forEach((h, idx) => {
      const matchedField = resolveCanonicalField(h);
      if (matchedField) {
        if (!fieldColumnMap.has(matchedField)) {
          fieldColumnMap.set(matchedField, []);
        }
        fieldColumnMap.get(matchedField)!.push({ index: idx, header: rawHeaders[idx] });
      }
    });

    // Check for ambiguous column mapping
    for (const [fieldKey, matches] of fieldColumnMap.entries()) {
      if (matches.length > 1) {
        const fieldLabel = IMPORT_FIELD_DEFINITIONS[fieldKey]?.label || fieldKey;
        const matchingHeaders = matches.map(m => `"${m.header}"`).join(', ');
        const errorMsg = `Ambiguous columns detected: multiple headers map to '${fieldLabel}' (${matchingHeaders}). Please remove duplicate column definitions.`;
        setFileError(errorMsg);
        toast.error(errorMsg);
        setPreviewRows([]);
        return;
      }
    }

    const getIndex = (fieldKey: string): number => {
      const matches = fieldColumnMap.get(fieldKey);
      return matches && matches.length > 0 ? matches[0].index : -1;
    };

    const matricIdx = getIndex('matricNumber');
    const staffIdIdx = getIndex('staffId');
    const nameIdx = getIndex('fullName');
    const firstNameIdx = getIndex('firstName');
    const middleNameIdx = getIndex('middleName');
    const lastNameIdx = getIndex('lastName');
    const levelIdx = getIndex('level');
    const deptIdx = getIndex('department');
    const progIdx = getIndex('programme');
    const sessionIdx = getIndex('academicSession');
    const semesterIdx = getIndex('semester');
    const designationIdx = getIndex('designation');
    const staffTypeIdx = getIndex('staffType');
    const emailIdx = getIndex('email');
    const phoneIdx = getIndex('phone');
    const codeIdx = getIndex('code');
    const titleIdx = getIndex('title');
    const unitsIdx = getIndex('creditUnits');
    const isGeneralIdx = getIndex('isGeneral');

    if (entityType === 'student' && onPreview) {
      // Capture incoming CSV labels per row so backend errors can show row context without reading cross-dept DB records
      const csvRowInfo = new Map<number, { identifier: string; name: string; detail: string }>();
      for (let i = 1; i < rawLines.length; i++) {
        const line = rawLines[i];
        if (!line) continue;
        const cols = parseCSVLine(line);
        const rowNumber = i + 1;
        const matric = (matricIdx >= 0 ? cols[matricIdx] : cols[0] || '').trim();
        let incomingName = (nameIdx >= 0 ? cols[nameIdx] : '').trim();
        if (!incomingName) {
          incomingName = [
            firstNameIdx >= 0 ? cols[firstNameIdx]?.trim() : '',
            middleNameIdx >= 0 ? cols[middleNameIdx]?.trim() : '',
            lastNameIdx >= 0 ? cols[lastNameIdx]?.trim() : '',
          ].filter(Boolean).join(' ');
        }
        const lvl = (levelIdx >= 0 ? cols[levelIdx] : '').trim();
        const deptVal = (deptIdx >= 0 ? cols[deptIdx] : '').trim();
        csvRowInfo.set(rowNumber, {
          identifier: matric || `ROW #${rowNumber}`,
          name: incomingName || '—',
          detail: [lvl ? `Level ${lvl}` : null, deptVal || null].filter(Boolean).join(' • ') || 'Student record',
        });
      }

      try {
        const backendPreview = await onPreview(csvText);
        const backendRows: ParsedImportRow[] = [];

        for (const err of backendPreview.errors || []) {
          const info = csvRowInfo.get(err.row);
          const isScopeErr = String(err.reason || '').toLowerCase().includes('scope');
          backendRows.push({
            rowNumber: err.row,
            identifier: err.matricNumber || info?.identifier || `ROW #${err.row}`,
            name: info?.name || '—',
            detail: info?.detail || 'Validation error',
            status: 'error',
            statusLabel: isScopeErr ? 'Scope Mismatch' : 'Invalid Row',
            reason: err.reason,
            payload: null,
          });
        }

        for (const item of backendPreview.preview || []) {
          if (item.action === 'SKIP' || item.status === 'SKIP') {
            backendRows.push({
              rowNumber: item.row,
              identifier: item.matricNumber,
              name: item.fullName,
              detail: `Level ${item.level}`,
              status: 'duplicate_db',
              statusLabel: 'Already Registered',
              reason: item.reason,
              payload: null,
            });
          } else {
            backendRows.push({
              rowNumber: item.row,
              identifier: item.matricNumber,
              name: item.fullName,
              detail: `Level ${item.level} • ${item.departmentName || item.departmentCode}`,
              status: 'valid_new',
              statusLabel: 'New Student',
              reason: 'Valid new student registration (biometric enrollment pending)',
              payload: {
                matricNumber: item.matricNumber,
                fullName: item.fullName,
                firstName: item.firstName,
                middleName: item.middleName,
                lastName: item.lastName,
                level: item.level,
                departmentId: item.departmentId,
                departmentCode: item.departmentCode,
                departmentName: item.departmentName,
                programme: item.programme,
                email: item.email,
                contactEmail: item.email,
                phone: item.phone,
                contactPhone: item.phone,
              },
            });
          }
        }

        backendRows.sort((a, b) => a.rowNumber - b.rowNumber);
        setPreviewRows(backendRows);
        return;
      } catch (err: any) {
        const msg = err?.message || 'Failed to validate uploaded CSV against backend preview service';
        setFileError(msg);
        toast.error(msg);
        setPreviewRows([]);
        return;
      }
    }

    const rows: ParsedImportRow[] = [];
    const seenIdentifiersInFile = new Map<string, number>();

    const existingStudents = existingData.students || [];
    const existingStaff = existingData.staff || [];
    const existingLecturers = existingData.lecturers || [];
    const existingCourses = existingData.courses || [];
    const departments = existingData.departments || [];

    const isHOD = userRole === 'hod';
    const hodDeptId = userDepartmentId;

    for (let i = 1; i < rawLines.length; i++) {
      const line = rawLines[i];
      if (!line) continue;
      const cols = parseCSVLine(line);
      const rowNumber = i + 1; // 1-based line number (header is row 1)

      if (entityType === 'student') {
        const matric = matricIdx >= 0 ? cols[matricIdx] : cols[0] || '';
        let name = nameIdx >= 0 ? cols[nameIdx] : '';
        let firstName = firstNameIdx >= 0 ? cols[firstNameIdx].trim() : '';
        let lastName = lastNameIdx >= 0 ? cols[lastNameIdx].trim() : '';
        let middleName = middleNameIdx >= 0 ? cols[middleNameIdx].trim() : '';
        if (!name && (firstName || lastName)) {
          name = [firstName, middleName, lastName].filter(Boolean).join(' ');
        }
        if (!name && nameIdx < 0 && firstNameIdx < 0 && cols[1]) {
          name = cols[1];
        }

        if (name && (!firstName || !lastName)) {
          const parts = name.trim().split(/\s+/);
          if (!firstName) firstName = parts[0] || '';
          if (!lastName) {
            if (parts.length === 2) {
              lastName = parts[1];
            } else if (parts.length >= 3) {
              if (!middleName) middleName = parts.slice(1, -1).join(' ');
              lastName = parts[parts.length - 1];
            } else {
              lastName = parts[0] || '';
            }
          }
        }
        const rawLevel = levelIdx >= 0 ? cols[levelIdx] : '';
        let lvl = 100;
        const deptVal = deptIdx >= 0 ? cols[deptIdx] : '';
        const prog = progIdx >= 0 ? cols[progIdx] : 'B.Sc. Computer Science';
        const session = sessionIdx >= 0 ? cols[sessionIdx] : '2026/2027';
        const semester = semesterIdx >= 0 ? Number(cols[semesterIdx]) : 1;
        const email = emailIdx >= 0 ? cols[emailIdx].trim() : '';
        const phone = phoneIdx >= 0 ? cols[phoneIdx].trim() : '';

        const cleanMatric = matric.trim();
        const cleanName = name.trim();
        const normMatric = cleanMatric.toUpperCase();

        // 1. Missing required fields check
        if (!cleanMatric || !cleanName) {
          rows.push({
            rowNumber,
            identifier: cleanMatric || 'MISSING',
            name: cleanName || 'MISSING',
            detail: `Level ${rawLevel || lvl} • ${prog}`,
            status: 'error',
            statusLabel: 'Invalid Row',
            reason: 'Missing Matriculation Number or Full Name',
            payload: null,
          });
          continue;
        }

        // 2. Department resolution & scoping check (must happen before validating level against department)
        let resolvedDept = departments[0];
        let resolvedDeptId = departments[0]?.id || '';
        let resolvedDeptName = departments[0]?.name || 'Unassigned';
        let resolvedDeptCode = departments[0]?.code || '';
        if (deptVal) {
          const matchDept = departments.find(d =>
            d.id.toLowerCase() === deptVal.toLowerCase() ||
            d.code.toLowerCase() === deptVal.toLowerCase() ||
            d.name.toLowerCase() === deptVal.toLowerCase()
          );
          if (matchDept) {
            resolvedDept = matchDept;
            resolvedDeptId = matchDept.id;
            resolvedDeptName = matchDept.name;
            resolvedDeptCode = matchDept.code;
          } else {
            rows.push({
              rowNumber,
              identifier: cleanMatric,
              name: cleanName,
              detail: `Level ${rawLevel || '?'} • ${deptVal}`,
              status: 'error',
              statusLabel: 'Invalid Department',
              reason: `Department "${deptVal}" does not exist in institutional registry`,
              payload: null,
            });
            continue;
          }
        }
        if (isHOD && hodDeptId) {
          const hodDeptObj = departments.find(d => d.id === hodDeptId);
          if (hodDeptObj) resolvedDept = hodDeptObj;
          resolvedDeptId = hodDeptId;
          resolvedDeptName = userDepartmentName || resolvedDept?.name || 'Department';
          if (deptVal) {
            const matchDept = departments.find(d =>
              d.id.toLowerCase() === deptVal.toLowerCase() ||
              d.code.toLowerCase() === deptVal.toLowerCase() ||
              d.name.toLowerCase() === deptVal.toLowerCase()
            );
            if (matchDept && matchDept.id !== hodDeptId) {
              rows.push({
                rowNumber,
                identifier: cleanMatric,
                name: cleanName,
                detail: `Level ${rawLevel || '?'} • ${deptVal}`,
                status: 'error',
                statusLabel: 'Scope Mismatch',
                reason: `Department (${deptVal}) is outside authorized HOD scope (${userDepartmentName})`,
                payload: null,
              });
              continue;
            }
          }
        }

        // 2b. Validate Level strictly against resolved department's configured levels
        const studentDeptLevels = getDepartmentLevels(resolvedDept);
        if (resolvedDept && studentDeptLevels.length === 0) {
          rows.push({
            rowNumber,
            identifier: cleanMatric,
            name: cleanName,
            detail: `${resolvedDeptName} • Levels Unconfigured`,
            status: 'error',
            statusLabel: 'Levels Unconfigured',
            reason: `Department "${resolvedDeptName}" has no academic levels configured.`,
            payload: null,
          });
          continue;
        }
        if (rawLevel && rawLevel.trim()) {
          const parsedLevel = Number(rawLevel.trim());
          if (
            isNaN(parsedLevel) ||
            (resolvedDept && !studentDeptLevels.includes(parsedLevel)) ||
            (!resolvedDept && (parsedLevel < 100 || parsedLevel > 900))
          ) {
            rows.push({
              rowNumber,
              identifier: cleanMatric,
              name: cleanName,
              detail: `Invalid Level: ${rawLevel} • ${resolvedDeptName}`,
              status: 'error',
              statusLabel: 'Invalid Level',
              reason: resolvedDept
                ? `Level ${rawLevel} is not configured for ${resolvedDeptName} (allowed: ${studentDeptLevels.join(', ')})`
                : `Academic level must be an integer between 100 and 900 (received: "${rawLevel}")`,
              payload: null,
            });
            continue;
          }
          lvl = parsedLevel;
        } else if (studentDeptLevels.length > 0 && !studentDeptLevels.includes(lvl)) {
          lvl = studentDeptLevels[0];
        }

        // 3. Email format validation (if provided)
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          rows.push({
            rowNumber,
            identifier: cleanMatric,
            name: cleanName,
            detail: `Level ${lvl} • ${email}`,
            status: 'error',
            statusLabel: 'Invalid Email',
            reason: `Invalid email address format: "${email}"`,
            payload: null,
          });
          continue;
        }

        // 3. Duplicate within uploaded file check
        if (seenIdentifiersInFile.has(normMatric)) {
          const firstRow = seenIdentifiersInFile.get(normMatric);
          rows.push({
            rowNumber,
            identifier: cleanMatric,
            name: cleanName,
            detail: `Level ${lvl} • ${resolvedDeptName}`,
            status: 'duplicate_file',
            statusLabel: 'File Duplicate',
            reason: `Matriculation Number appears more than once in uploaded file (first seen on Row ${firstRow})`,
            payload: null,
          });
          continue;
        }
        seenIdentifiersInFile.set(normMatric, rowNumber);

        // 4. Existing record in BCAMS database check
        const existingStudent = existingStudents.find(
          s => s.matricNumber.trim().toUpperCase() === normMatric
        );

        if (existingStudent) {
          rows.push({
            rowNumber,
            identifier: cleanMatric,
            name: cleanName,
            detail: `Level ${lvl} • ${existingStudent.departmentName}`,
            status: 'duplicate_db',
            statusLabel: 'Already Registered',
            reason: `Student '${cleanMatric}' is already registered in the institutional registry.`,
            payload: null,
          });
        } else {
          rows.push({
            rowNumber,
            identifier: cleanMatric,
            name: cleanName,
            detail: `Level ${lvl} • ${resolvedDeptName}`,
            status: 'valid_new',
            statusLabel: 'New Student',
            reason: 'Valid new student registration (biometric enrollment pending)',
            payload: {
              matricNumber: cleanMatric,
              fullName: cleanName,
              firstName: firstName || cleanName.split(/\s+/)[0] || '',
              lastName: lastName || cleanName.split(/\s+/).slice(-1)[0] || '',
              level: lvl,
              departmentId: resolvedDeptId,
              departmentCode: resolvedDeptCode,
              departmentName: resolvedDeptName,
              programme: prog,
              email: email || undefined,
              contactEmail: email || undefined,
              phone: phone || undefined,
              contactPhone: phone || undefined,
            },
          });
        }
      } else if (entityType === 'staff') {
        const staffId = staffIdIdx >= 0 ? cols[staffIdIdx] : cols[0] || '';
        let name = nameIdx >= 0 ? cols[nameIdx] : '';
        let firstName = firstNameIdx >= 0 ? cols[firstNameIdx].trim() : '';
        let lastName = lastNameIdx >= 0 ? cols[lastNameIdx].trim() : '';
        let middleName = middleNameIdx >= 0 ? cols[middleNameIdx].trim() : '';
        if (!name && (firstName || lastName)) {
          name = [firstName, middleName, lastName].filter(Boolean).join(' ');
        }
        if (!name && nameIdx < 0 && firstNameIdx < 0 && cols[1]) {
          name = cols[1];
        }

        if (name && (!firstName || !lastName)) {
          const parts = name.trim().split(/\s+/);
          if (!firstName) firstName = parts[0] || '';
          if (!lastName) {
            if (parts.length === 2) {
              lastName = parts[1];
            } else if (parts.length >= 3) {
              if (!middleName) middleName = parts.slice(1, -1).join(' ');
              lastName = parts[parts.length - 1];
            } else {
              lastName = parts[0] || '';
            }
          }
        }
        const designation = designationIdx >= 0 ? cols[designationIdx] : 'Staff Member';
        const staffTypeVal = staffTypeIdx >= 0 ? cols[staffTypeIdx].toLowerCase() : 'non_academic';
        const deptVal = deptIdx >= 0 ? cols[deptIdx] : '';
        const email = emailIdx >= 0 ? cols[emailIdx].trim() : '';
        const phone = phoneIdx >= 0 ? cols[phoneIdx].trim() : '';

        const cleanStaffId = staffId.trim();
        const cleanName = name.trim();
        const normStaffId = cleanStaffId.toLowerCase();
        const isAcademic = staffTypeVal.includes('acad');

        // 1. Missing required fields check
        if (!cleanStaffId || !cleanName) {
          rows.push({
            rowNumber,
            identifier: cleanStaffId || 'MISSING',
            name: cleanName || 'MISSING',
            detail: designation,
            status: 'error',
            statusLabel: 'Invalid Row',
            reason: 'Missing Staff ID or Full Name',
            payload: null,
          });
          continue;
        }

        // 2. Email format validation (if provided)
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          rows.push({
            rowNumber,
            identifier: cleanStaffId,
            name: cleanName,
            detail: `${designation} • ${email}`,
            status: 'error',
            statusLabel: 'Invalid Email',
            reason: `Invalid email address format: "${email}"`,
            payload: null,
          });
          continue;
        }

        // 3. Department scoping check
        let resolvedDeptId = departments[0]?.id || 'dept-cs';
        let resolvedDeptName = departments[0]?.name || 'Computer Science';
        let resolvedDeptCode = departments[0]?.code || 'CSC';
        if (deptVal) {
          const matchDept = departments.find(d =>
            d.id.toLowerCase() === deptVal.toLowerCase() ||
            d.code.toLowerCase() === deptVal.toLowerCase() ||
            d.name.toLowerCase() === deptVal.toLowerCase()
          );
          if (matchDept) {
            resolvedDeptId = matchDept.id;
            resolvedDeptName = matchDept.name;
            resolvedDeptCode = matchDept.code;
          } else {
            rows.push({
              rowNumber,
              identifier: cleanStaffId,
              name: cleanName,
              detail: `${designation} • ${deptVal}`,
              status: 'error',
              statusLabel: 'Invalid Department',
              reason: `Department "${deptVal}" does not exist in institutional registry`,
              payload: null,
            });
            continue;
          }
        }
        if (isHOD && hodDeptId) {
          resolvedDeptId = hodDeptId;
          resolvedDeptName = userDepartmentName || 'Department';
          if (deptVal) {
            const matchDept = departments.find(d =>
              d.id.toLowerCase() === deptVal.toLowerCase() ||
              d.code.toLowerCase() === deptVal.toLowerCase() ||
              d.name.toLowerCase() === deptVal.toLowerCase()
            );
            if (matchDept && matchDept.id !== hodDeptId) {
              rows.push({
                rowNumber,
                identifier: cleanStaffId,
                name: cleanName,
                detail: `${designation} • ${deptVal}`,
                status: 'error',
                statusLabel: 'Scope Mismatch',
                reason: `Department (${deptVal}) is outside authorized HOD scope (${userDepartmentName})`,
                payload: null,
              });
              continue;
            }
          }
        }

        // 4. Duplicate within uploaded file check
        if (seenIdentifiersInFile.has(normStaffId)) {
          const firstRow = seenIdentifiersInFile.get(normStaffId);
          rows.push({
            rowNumber,
            identifier: cleanStaffId,
            name: cleanName,
            detail: `${designation} • ${resolvedDeptName}`,
            status: 'duplicate_file',
            statusLabel: 'File Duplicate',
            reason: `Staff ID appears more than once in uploaded file (first seen on Row ${firstRow})`,
            payload: null,
          });
          continue;
        }
        seenIdentifiersInFile.set(normStaffId, rowNumber);

        // 5. Existing record in BCAMS database check
        const existingStaffMember = existingStaff.find(
          s => s.staffId.trim().toLowerCase() === normStaffId
        );

        if (existingStaffMember) {
          rows.push({
            rowNumber,
            identifier: cleanStaffId,
            name: cleanName,
            detail: `${designation} • ${existingStaffMember.departmentName}`,
            status: 'duplicate_db',
            statusLabel: 'Already Registered',
            reason: `Staff ID ${cleanStaffId} already exists in institutional registry (${existingStaffMember.fullName})`,
            payload: null,
          });
        } else {
          rows.push({
            rowNumber,
            identifier: cleanStaffId,
            name: cleanName,
            detail: `${designation} • ${isAcademic ? 'Academic' : 'Non-Academic'} • ${resolvedDeptName}`,
            status: 'valid_new',
            statusLabel: 'New Staff',
            reason: 'Valid new staff member (biometric enrollment pending)',
            payload: {
              staffId: cleanStaffId,
              staffNumber: cleanStaffId,
              fullName: cleanName,
              firstName: firstName || cleanName.split(/\s+/)[0] || '',
              lastName: lastName || cleanName.split(/\s+/).slice(-1)[0] || '',
              designation,
              staffType: isAcademic ? 'academic' : 'non_academic',
              isLecturer: isAcademic,
              departmentId: resolvedDeptId,
              departmentCode: resolvedDeptCode,
              departmentName: resolvedDeptName,
              middleName: middleName || undefined,
              email: email || undefined,
              contactEmail: email || undefined,
              phone: phone || undefined,
              contactPhone: phone || undefined,
            },
          });
        }
      } else if (entityType === 'lecturer') {
        const staffId = staffIdIdx >= 0 ? cols[staffIdIdx] : cols[0] || '';
        let name = nameIdx >= 0 ? cols[nameIdx] : '';
        let firstName = firstNameIdx >= 0 ? cols[firstNameIdx].trim() : '';
        let lastName = lastNameIdx >= 0 ? cols[lastNameIdx].trim() : '';
        let middleName = middleNameIdx >= 0 ? cols[middleNameIdx].trim() : '';
        if (!name && (firstName || lastName)) {
          name = [firstName, middleName, lastName].filter(Boolean).join(' ');
        }
        if (!name && nameIdx < 0 && firstNameIdx < 0 && cols[1]) {
          name = cols[1];
        }

        if (name && (!firstName || !lastName)) {
          const parts = name.trim().split(/\s+/);
          if (!firstName) firstName = parts[0] || '';
          if (!lastName) {
            if (parts.length === 2) {
              lastName = parts[1];
            } else if (parts.length >= 3) {
              if (!middleName) middleName = parts.slice(1, -1).join(' ');
              lastName = parts[parts.length - 1];
            } else {
              lastName = parts[0] || '';
            }
          }
        }
        const designation = designationIdx >= 0 ? cols[designationIdx] : 'Lecturer';
        const deptVal = deptIdx >= 0 ? cols[deptIdx] : '';
        const email = emailIdx >= 0 ? cols[emailIdx].trim() : '';
        const phone = phoneIdx >= 0 ? cols[phoneIdx].trim() : '';

        const cleanStaffId = staffId.trim();
        const cleanName = name.trim();
        const normStaffId = cleanStaffId.toLowerCase();

        // 1. Missing required fields check
        if (!cleanStaffId || !cleanName) {
          rows.push({
            rowNumber,
            identifier: cleanStaffId || 'MISSING',
            name: cleanName || 'MISSING',
            detail: designation,
            status: 'error',
            statusLabel: 'Invalid Row',
            reason: 'Missing Staff ID or Full Name',
            payload: null,
          });
          continue;
        }

        // 2. Email format validation
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          rows.push({
            rowNumber,
            identifier: cleanStaffId,
            name: cleanName,
            detail: `${designation} • ${email}`,
            status: 'error',
            statusLabel: 'Invalid Email',
            reason: `Invalid email address format: "${email}"`,
            payload: null,
          });
          continue;
        }

        // 3. Department scoping check
        let resolvedDeptId = departments[0]?.id || 'dept-cs';
        let resolvedDeptName = departments[0]?.name || 'Computer Science';
        let resolvedDeptCode = departments[0]?.code || 'CSC';
        if (deptVal) {
          const matchDept = departments.find(d =>
            d.id.toLowerCase() === deptVal.toLowerCase() ||
            d.code.toLowerCase() === deptVal.toLowerCase() ||
            d.name.toLowerCase() === deptVal.toLowerCase()
          );
          if (matchDept) {
            resolvedDeptId = matchDept.id;
            resolvedDeptName = matchDept.name;
            resolvedDeptCode = matchDept.code;
          } else {
            rows.push({
              rowNumber,
              identifier: cleanStaffId,
              name: cleanName,
              detail: `${designation} • ${deptVal}`,
              status: 'error',
              statusLabel: 'Invalid Department',
              reason: `Department "${deptVal}" does not exist in institutional registry`,
              payload: null,
            });
            continue;
          }
        }
        if (isHOD && hodDeptId) {
          resolvedDeptId = hodDeptId;
          resolvedDeptName = userDepartmentName || 'Department';
          if (deptVal) {
            const matchDept = departments.find(d =>
              d.id.toLowerCase() === deptVal.toLowerCase() ||
              d.code.toLowerCase() === deptVal.toLowerCase() ||
              d.name.toLowerCase() === deptVal.toLowerCase()
            );
            if (matchDept && matchDept.id !== hodDeptId) {
              rows.push({
                rowNumber,
                identifier: cleanStaffId,
                name: cleanName,
                detail: `${designation} • ${deptVal}`,
                status: 'error',
                statusLabel: 'Scope Mismatch',
                reason: `Department (${deptVal}) is outside authorized HOD scope (${userDepartmentName})`,
                payload: null,
              });
              continue;
            }
          }
        }

        // 4. Duplicate within uploaded file check
        if (seenIdentifiersInFile.has(normStaffId)) {
          const firstRow = seenIdentifiersInFile.get(normStaffId);
          rows.push({
            rowNumber,
            identifier: cleanStaffId,
            name: cleanName,
            detail: `${designation} • ${resolvedDeptName}`,
            status: 'duplicate_file',
            statusLabel: 'File Duplicate',
            reason: `Staff ID appears more than once in uploaded file (first seen on Row ${firstRow})`,
            payload: null,
          });
          continue;
        }
        seenIdentifiersInFile.set(normStaffId, rowNumber);

        // 5. Existing Lecturer check
        const existingLecturer = existingLecturers.find(
          l => l.staffId.trim().toLowerCase() === normStaffId
        );

        if (existingLecturer) {
          rows.push({
            rowNumber,
            identifier: cleanStaffId,
            name: cleanName,
            detail: `${designation} • ${existingLecturer.departmentName}`,
            status: 'duplicate_db',
            statusLabel: 'Already Lecturer',
            reason: `Lecturer with Staff ID ${cleanStaffId} already registered in lecturer directory`,
            payload: null,
          });
          continue;
        }

        // 6. Existing Staff member check -> Preserves Person -> Staff -> Lecturer identity
        const existingStaffMember = existingStaff.find(
          s => s.staffId.trim().toLowerCase() === normStaffId
        );

        if (existingStaffMember) {
          rows.push({
            rowNumber,
            identifier: cleanStaffId,
            name: cleanName,
            detail: `${designation} • Links to ${existingStaffMember.departmentName} Staff`,
            status: 'valid_link',
            statusLabel: 'Link Staff Identity',
            reason: `Reuses existing Staff identity (${existingStaffMember.fullName}) without creating duplicate Person`,
            payload: {
              staffId: cleanStaffId,
              staffNumber: cleanStaffId,
              fullName: cleanName || existingStaffMember.fullName,
              firstName: firstName || cleanName.split(/\s+/)[0] || '',
              lastName: lastName || cleanName.split(/\s+/).slice(-1)[0] || '',
              designation: designation || existingStaffMember.designation,
              departmentId: deptVal ? resolvedDeptId : existingStaffMember.departmentId,
              departmentCode: deptVal ? resolvedDeptCode : ((existingStaffMember as any).departmentCode || resolvedDeptCode),
              departmentName: deptVal ? resolvedDeptName : existingStaffMember.departmentName,
              middleName: middleName || (existingStaffMember as any).middleName || undefined,
              email: email || (existingStaffMember as any).email || existingStaffMember.contactEmail,
              contactEmail: email || existingStaffMember.contactEmail || (existingStaffMember as any).email,
              phone: phone || (existingStaffMember as any).phone || existingStaffMember.contactPhone,
              contactPhone: phone || existingStaffMember.contactPhone || (existingStaffMember as any).phone,
            },
          });
        } else {
          rows.push({
            rowNumber,
            identifier: cleanStaffId,
            name: cleanName,
            detail: `${designation} • ${resolvedDeptName}`,
            status: 'valid_new',
            statusLabel: 'New Staff + Lecturer',
            reason: 'Creates underlying Staff identity and links Lecturer role (biometric enrollment pending)',
            payload: {
              staffId: cleanStaffId,
              staffNumber: cleanStaffId,
              fullName: cleanName,
              firstName: firstName || cleanName.split(/\s+/)[0] || '',
              lastName: lastName || cleanName.split(/\s+/).slice(-1)[0] || '',
              designation,
              departmentId: resolvedDeptId,
              departmentCode: resolvedDeptCode,
              departmentName: resolvedDeptName,
              middleName: middleName || undefined,
              email: email || undefined,
              contactEmail: email || undefined,
              phone: phone || undefined,
              contactPhone: phone || undefined,
            },
          });
        }
      } else if (entityType === 'course') {
        const rawCode = codeIdx >= 0 ? cols[codeIdx] : cols[0] || '';
        const rawTitle = titleIdx >= 0 ? cols[titleIdx] : (nameIdx >= 0 ? cols[nameIdx] : cols[1] || '');
        const rawUnits = unitsIdx >= 0 ? cols[unitsIdx] : '3';
        const rawLevel = levelIdx >= 0 ? cols[levelIdx] : '';
        const rawSemester = semesterIdx >= 0 ? cols[semesterIdx] : '';
        const deptVal = deptIdx >= 0 ? cols[deptIdx] : '';
        const rawGeneral = isGeneralIdx >= 0 ? cols[isGeneralIdx] : 'false';

        const cleanCode = rawCode.trim().toUpperCase();
        const cleanTitle = rawTitle.trim();
        const creditUnits = Number(rawUnits) || 3;
        const isGeneral = rawGeneral.toLowerCase() === 'true' || rawGeneral.toLowerCase() === 'yes' || rawGeneral === '1';

        // 1. Missing required fields check
        if (!cleanCode || !cleanTitle) {
          rows.push({
            rowNumber,
            identifier: cleanCode || 'MISSING',
            name: cleanTitle || 'MISSING',
            detail: `${rawUnits} CU • Level ${rawLevel || '?'}`,
            status: 'error',
            statusLabel: 'Invalid Row',
            reason: 'Missing Course Code or Course Title',
            payload: null,
          });
          continue;
        }

        // 2. Validate numeric creditUnits
        const parsedUnits = Number(rawUnits);
        if (rawUnits && (isNaN(parsedUnits) || parsedUnits <= 0 || parsedUnits > 12)) {
          rows.push({
            rowNumber,
            identifier: cleanCode,
            name: cleanTitle,
            detail: `${rawUnits} CU • Level ${rawLevel || '?'}`,
            status: 'error',
            statusLabel: 'Invalid Units',
            reason: `Credit units must be a valid number between 1 and 12 (received: "${rawUnits}")`,
            payload: null,
          });
          continue;
        }

        // 3. Validate level
        if (!rawLevel || !rawLevel.trim()) {
          rows.push({
            rowNumber,
            identifier: cleanCode,
            name: cleanTitle,
            detail: `${creditUnits} CU • Missing Level`,
            status: 'error',
            statusLabel: 'Missing Level',
            reason: 'Course Level is required and must be an integer between 100 and 900',
            payload: null,
          });
          continue;
        }
        const parsedLevel = Number(rawLevel.trim());
        if (isNaN(parsedLevel) || parsedLevel < 100 || parsedLevel > 900) {
          rows.push({
            rowNumber,
            identifier: cleanCode,
            name: cleanTitle,
            detail: `${creditUnits} CU • Level ${rawLevel}`,
            status: 'error',
            statusLabel: 'Invalid Level',
            reason: `Academic level must be between 100 and 900 (received: "${rawLevel}")`,
            payload: null,
          });
          continue;
        }
        const levelNum = parsedLevel;

        // 4. Validate semester
        if (!rawSemester || !rawSemester.trim()) {
          rows.push({
            rowNumber,
            identifier: cleanCode,
            name: cleanTitle,
            detail: `${creditUnits} CU • Level ${levelNum}`,
            status: 'error',
            statusLabel: 'Missing Semester',
            reason: 'Semester is required and must be 1 or 2',
            payload: null,
          });
          continue;
        }
        const cleanSem = rawSemester.toLowerCase().trim();
        if (!['1', '2', 'first', 'second', 'semester 1', 'semester 2', 'harmattan', 'rain'].includes(cleanSem)) {
          rows.push({
            rowNumber,
            identifier: cleanCode,
            name: cleanTitle,
            detail: `${creditUnits} CU • Semester ${rawSemester}`,
            status: 'error',
            statusLabel: 'Invalid Semester',
            reason: `Semester must be 1 or 2 (received: "${rawSemester}")`,
            payload: null,
          });
          continue;
        }
        const semesterNum = (cleanSem === '2' || cleanSem === 'second' || cleanSem === 'semester 2' || cleanSem === 'rain') ? 2 : 1;

        // 5. Department resolution & level check
        let resolvedDept = departments[0];
        let resolvedDeptId = departments[0]?.id || '';
        let resolvedDeptName = departments[0]?.name || 'Unassigned';
        let resolvedDeptCode = departments[0]?.code || '';
        if (deptVal) {
          const matchDept = departments.find(d =>
            d.id.toLowerCase() === deptVal.toLowerCase() ||
            d.code.toLowerCase() === deptVal.toLowerCase() ||
            d.name.toLowerCase() === deptVal.toLowerCase()
          );
          if (matchDept) {
            resolvedDept = matchDept;
            resolvedDeptId = matchDept.id;
            resolvedDeptName = matchDept.name;
            resolvedDeptCode = matchDept.code;
          } else if (!isGeneral) {
            rows.push({
              rowNumber,
              identifier: cleanCode,
              name: cleanTitle,
              detail: `${creditUnits} CU • Unknown Dept: ${deptVal}`,
              status: 'error',
              statusLabel: 'Invalid Department',
              reason: `Department "${deptVal}" does not exist in institutional registry`,
              payload: null,
            });
            continue;
          }
        }

        if (isHOD && hodDeptId && !isGeneral) {
          const hodDeptObj = departments.find(d => d.id === hodDeptId);
          if (hodDeptObj) resolvedDept = hodDeptObj;
          resolvedDeptId = hodDeptId;
          resolvedDeptName = userDepartmentName || resolvedDept?.name || 'Department';
          if (deptVal) {
            const matchDept = departments.find(d =>
              d.id.toLowerCase() === deptVal.toLowerCase() ||
              d.code.toLowerCase() === deptVal.toLowerCase()
            );
            if (matchDept && matchDept.id !== hodDeptId) {
              rows.push({
                rowNumber,
                identifier: cleanCode,
                name: cleanTitle,
                detail: `${creditUnits} CU • ${deptVal}`,
                status: 'error',
                statusLabel: 'Scope Mismatch',
                reason: `Department (${deptVal}) is outside authorized HOD scope (${userDepartmentName})`,
                payload: null,
              });
              continue;
            }
          }
        }

        const courseDeptLevels = getDepartmentLevels(resolvedDept);
        if (resolvedDept && courseDeptLevels.length === 0) {
          rows.push({
            rowNumber,
            identifier: cleanCode,
            name: cleanTitle,
            detail: `${creditUnits} CU • ${resolvedDeptName}`,
            status: 'error',
            statusLabel: 'Levels Unconfigured',
            reason: `Department "${resolvedDeptName}" has no academic levels configured.`,
            payload: null,
          });
          continue;
        }
        if (resolvedDept && !courseDeptLevels.includes(levelNum)) {
          rows.push({
            rowNumber,
            identifier: cleanCode,
            name: cleanTitle,
            detail: `${creditUnits} CU • Level ${levelNum}`,
            status: 'error',
            statusLabel: 'Invalid Level',
            reason: `Level ${levelNum} is not configured for ${resolvedDeptName} (allowed: ${courseDeptLevels.join(', ')})`,
            payload: null,
          });
          continue;
        }

        // 6. Duplicate offering within uploaded file check
        const offeringKey = `${cleanCode}_${semesterNum}`;
        if (seenIdentifiersInFile.has(offeringKey)) {
          const firstRow = seenIdentifiersInFile.get(offeringKey);
          rows.push({
            rowNumber,
            identifier: cleanCode,
            name: cleanTitle,
            detail: `${creditUnits} CU • Level ${levelNum} • Sem ${semesterNum}`,
            status: 'duplicate_file',
            statusLabel: 'File Duplicate',
            reason: `Course offering for ${cleanCode} in semester ${semesterNum} appears more than once in uploaded file (first seen on Row ${firstRow})`,
            payload: null,
          });
          continue;
        }
        seenIdentifiersInFile.set(offeringKey, rowNumber);

        // 7. Existing record in database check
        const existingCourse = existingCourses.find(
          c => c.code.trim().toUpperCase() === cleanCode
        );

        if (existingCourse) {
          const hasIdenticalActiveOffering =
            existingCourse.isOfferedInSession &&
            Number(existingCourse.level) === levelNum &&
            Number(existingCourse.semester) === semesterNum;

          if (hasIdenticalActiveOffering) {
            rows.push({
              rowNumber,
              identifier: cleanCode,
              name: cleanTitle,
              detail: `${existingCourse.creditUnits} CU • ${existingCourse.departmentName}`,
              status: 'duplicate_db',
              statusLabel: 'Already Registered',
              reason: `Course Code "${cleanCode}" already exists in curriculum with active session offering`,
              payload: null,
            });
            continue;
          }

          rows.push({
            rowNumber,
            identifier: cleanCode,
            name: cleanTitle,
            detail: `${creditUnits} CU • Level ${levelNum} • ${resolvedDeptName}`,
            status: 'valid_update',
            statusLabel: 'Catalogue Update',
            reason: `Reuses catalogue course and establishes/updates active session offering (Level ${levelNum}, Sem ${semesterNum})`,
            payload: {
              rowNumber,
              code: cleanCode,
              title: cleanTitle,
              creditUnits,
              level: levelNum,
              semester: semesterNum,
              departmentId: resolvedDeptId,
              departmentCode: resolvedDeptCode,
              departmentName: resolvedDeptName,
              isGeneral,
            },
          });
          continue;
        }

        // 8. Valid New Course
        rows.push({
          rowNumber,
          identifier: cleanCode,
          name: cleanTitle,
          detail: `${creditUnits} CU • Level ${levelNum} • ${resolvedDeptName}`,
          status: 'valid_new',
          statusLabel: 'Valid Course',
          reason: 'Valid curriculum course definition ready for registration',
          payload: {
            rowNumber,
            code: cleanCode,
            title: cleanTitle,
            creditUnits,
            level: levelNum,
            semester: semesterNum,
            departmentId: resolvedDeptId,
            departmentCode: resolvedDeptCode,
            departmentName: resolvedDeptName,
            isGeneral,
          },
        });
      }
    }

    setPreviewRows(rows);
  };

  const validRows = useMemo(() => {
    return previewRows.filter(r => r.status === 'valid_new' || r.status === 'valid_update' || r.status === 'valid_link');
  }, [previewRows]);

  const duplicatesInFileCount = useMemo(() => {
    return previewRows.filter(r => r.status === 'duplicate_file').length;
  }, [previewRows]);

  const existingDuplicatesCount = useMemo(() => {
    return previewRows.filter(r => r.status === 'duplicate_db').length;
  }, [previewRows]);

  const errorsCount = useMemo(() => {
    return previewRows.filter(r => r.status === 'error').length;
  }, [previewRows]);

  const filteredPreviewRows = useMemo(() => {
    let rows = previewRows;
    if (filterTab === 'valid') {
      rows = rows.filter(r => r.status === 'valid_new' || r.status === 'valid_update' || r.status === 'valid_link');
    } else if (filterTab === 'duplicates') {
      rows = rows.filter(r => r.status === 'duplicate_file' || r.status === 'duplicate_db');
    } else if (filterTab === 'errors') {
      rows = rows.filter(r => r.status === 'error');
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      rows = rows.filter(r =>
        r.identifier.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q) ||
        r.detail.toLowerCase().includes(q) ||
        (r.reason && r.reason.toLowerCase().includes(q))
      );
    }
    return rows;
  }, [previewRows, filterTab, searchQuery]);

  const handleConfirmImport = async () => {
    if (validRows.length === 0) return;
    setIsExecuting(true);
    try {
      const payloads = validRows.map(r => ({ ...r.payload, rowNumber: r.rowNumber })).filter(Boolean);
      const result = await onImport(payloads);

      const successCount = result?.importedCount ?? payloads.length;
      const skippedFile = previewRows.filter(r => r.status === 'duplicate_file');
      const skippedDb = previewRows.filter(r => r.status === 'duplicate_db');
      const previewSkipped = [...skippedFile, ...skippedDb].map(r => ({
        rowNumber: r.rowNumber,
        identifier: r.identifier,
        reason: r.reason,
      }));
      const backendSkipped = Array.isArray(result?.skippedRows)
        ? result.skippedRows.map((s: any) => ({
            rowNumber: s.rowNumber ?? s.row,
            identifier: s.matricNumber || s.identifier || '',
            reason: s.reason,
          }))
        : [];
      const seenSkipIds = new Set(previewSkipped.map(s => String(s.identifier).toUpperCase()));
      const skippedRows = [
        ...previewSkipped,
        ...backendSkipped.filter((s: any) => !seenSkipIds.has(String(s.identifier).toUpperCase())),
      ];

      const parseErrors = previewRows.filter(r => r.status === 'error').map(r => ({
        row: r.rowNumber,
        identifier: r.identifier,
        reason: r.reason || 'Validation error',
      }));
      const backendErrors = result?.errors || [];
      const allErrors = [...parseErrors, ...backendErrors];

      setImportSummary({
        importedCount: successCount,
        skippedCount: skippedRows.length,
        failedCount: allErrors.length,
        updatedEnrollments: result?.updatedEnrollments,
        errors: allErrors,
        skippedRows,
      });

      toast.success(
        `Import completed successfully: ${successCount} record(s) processed.${result?.updatedEnrollments ? ` ${result.updatedEnrollments} progression update(s).` : ''
        }`
      );

      onSuccess();
    } catch (err: any) {
      console.error('Import execution error:', err);
      const backendErrors = Array.isArray(err?.details?.errors)
        ? err.details.errors.map((e: any) => ({ row: e.row, identifier: e.matricNumber || e.staffNumber || e.code, reason: e.reason }))
        : Array.isArray(err?.errors)
          ? err.errors.map((e: any) => ({ row: e.row, identifier: e.matricNumber || e.staffNumber || e.code, reason: e.reason }))
          : [{ reason: err?.message || 'Failed to complete bulk import' }];

      toast.error(err?.message || 'Failed to complete bulk import');
      setImportSummary({
        importedCount: 0,
        skippedCount: 0,
        failedCount: backendErrors.length || validRows.length,
        errors: backendErrors,
        skippedRows: [],
      });
    } finally {
      setIsExecuting(false);
    }
  };

  const tabClass = (active: boolean) =>
    `px-3 h-9 rounded-lg text-xs font-semibold transition-colors ${active ? 'bg-white text-primary shadow-sm' : 'text-slate-600 hover:text-slate-900'
    }`;

  return (
    <Dialog open={open} onOpenChange={(val) => {
      if (!val) handleReset();
      onOpenChange(val);
    }}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] flex flex-col p-0 gap-0 overflow-hidden rounded-xl border-slate-300">
        <DialogHeader className="px-7 pt-5 pb-4 text-left space-y-0">
          <DialogTitle className="text-xl text-slate-800 font-bold">
            {importSummary ? 'Bulk Import Results & Summary' : title}
          </DialogTitle>
          <DialogDescription className="text-[13px] text-slate-600 mt-1 max-w-xl">
            {importSummary
              ? 'Review the detailed outcome of the imported spreadsheet.'
              : description}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto space-y-4 px-7 py-5 text-xs text-slate-700">
          {/* Security alert if violation was triggered */}
          {securityViolation && (
            <div className="bg-rose-50 border border-rose-300 rounded-lg p-3.5 flex items-start gap-3 text-rose-900">
              <AlertTriangle className="h-5 w-5 text-rose-600 flex-shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold text-xs">Security Violation Detected</p>
                <p className="text-[11px] leading-relaxed text-rose-800">{securityViolation}</p>
              </div>
            </div>
          )}

          {/* File error alert if file reading or structure failed */}
          {fileError && (
            <div className="bg-slate-50 border border-slate-300 rounded-lg p-3.5 flex items-start gap-3 text-slate-800">
              <AlertTriangle className="h-5 w-5 text-slate-600 flex-shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold text-xs">File Upload Issue</p>
                <p className="text-[11px] leading-relaxed text-slate-600">{fileError}</p>
              </div>
            </div>
          )}

          {/* Import Summary View */}
          {importSummary ? (
            <div className="space-y-4">
              <div className="p-4 rounded-lg text-slate-800 flex items-start gap-3">
                {importSummary.failedCount === 0 ? (
                  <CheckCircle2 className="h-5 w-5 text-primary flex-shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle
                    className={`h-5 w-5 flex-shrink-0 mt-0.5 ${importSummary.importedCount > 0 ? 'text-slate-600' : 'text-rose-600'
                      }`}
                  />
                )}
                <div className="space-y-0.5">
                  <p className="font-bold text-[13px]">
                    {importSummary.failedCount === 0
                      ? 'Import Completed Successfully'
                      : importSummary.importedCount > 0
                        ? 'Import Completed with Warnings / Partial Failures'
                        : 'Import Failed'}
                  </p>
                  <p className="text-xs leading-relaxed text-slate-600">
                    {importSummary.importedCount} record(s) were persisted to the institutional database.
                    {importSummary.skippedCount > 0 && ` ${importSummary.skippedCount} duplicate record(s) were safely skipped.`}
                    {importSummary.failedCount > 0 && ` ${importSummary.failedCount} record(s) could not be imported.`}
                    {importSummary.updatedEnrollments ? ` ${importSummary.updatedEnrollments} academic progressions updated.` : ''}
                  </p>
                </div>
              </div>

              {/* Metric Counters */}
              <div className="grid grid-cols-3 gap-3">
                <StatTile label="Successfully Imported" value={importSummary.importedCount} tone="good" />
                <StatTile label="Skipped Duplicates" value={importSummary.skippedCount} tone="neutral" />
                <StatTile label="Failed / Rejected" value={importSummary.failedCount} tone="bad" />
              </div>

              {/* Errors breakdown */}
              {importSummary.errors.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 text-xs">
                      Failed Records ({importSummary.errors.length})
                    </span>
                    <span className="text-[11px] font-semibold text-rose-700">Requires correction</span>
                  </div>
                  <div className="border border-slate-200 rounded-lg max-h-40 overflow-y-auto divide-y divide-slate-200 bg-white text-xs">
                    {importSummary.errors.map((err, idx) => (
                      <div key={idx} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div className="flex items-center gap-2">
                          {err.row && <span className="font-mono text-[10px] text-slate-500">Row #{err.row}</span>}
                          {err.identifier && <span className="font-mono font-bold text-slate-800">{err.identifier}</span>}
                        </div>
                        <span className="text-[11px] text-rose-700 text-right">{err.reason}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Skipped duplicate records breakdown */}
              {importSummary.skippedRows.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 text-xs">
                      Skipped Records ({importSummary.skippedRows.length})
                    </span>
                    <span className="text-[11px] font-semibold text-slate-500">Preserved</span>
                  </div>
                  <div className="border border-slate-200 rounded-lg max-h-40 overflow-y-auto divide-y divide-slate-200 bg-white text-xs">
                    {importSummary.skippedRows.map((skip, idx) => (
                      <div key={idx} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[10px] text-slate-500">Row #{skip.rowNumber}</span>
                          <span className="font-mono font-bold text-slate-800">{skip.identifier}</span>
                        </div>
                        <span className="text-[11px] text-slate-500 text-right">{skip.reason}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Upload & Template Card */}
              <div
                className="border-[1.5px] border-dashed border-slate-400 rounded-lg p-6 text-center bg-slate-50 hover:bg-slate-100/70 transition-colors cursor-pointer"
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const file = e.dataTransfer.files?.[0];
                  if (file) handleProcessFile(file);
                }}
              >
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-emerald-50">
                  <Upload className="h-[18px] w-[18px] text-primary" />
                </span>
                <p className="font-semibold text-slate-800 text-sm mt-2">Select a CSV spreadsheet to upload</p>
                <p className="text-xs text-slate-600 mt-0.5">
                  Duplicate detection, HOD scope enforcement, and identity integrity rules are applied automatically.
                </p>
                <div
                  className="mt-4 flex flex-wrap items-center justify-center gap-3"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Button
                    size="sm"
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="h-11 px-5 rounded-[10px] bg-primary hover:bg-primary-600 text-white gap-2 text-[13px] font-semibold"
                    data-testid="bulk-import-browse-btn"
                  >
                    <Upload className="h-4 w-4" />
                    Browse CSV File
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    onClick={handleDownloadTemplate}
                    className="h-11 px-5 rounded-[10px] border-slate-300 text-slate-700 gap-2 text-[13px] font-semibold"
                  >
                    <Download className="h-4 w-4" />
                    Download Template CSV
                  </Button>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleFileChange}
                  className="hidden"
                  data-testid="bulk-import-file-input"
                />
              </div>

              {/* Loaded file chip */}
              {fileName && (
                <div className="inline-flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 font-mono text-xs font-medium text-emerald-800">
                  {isParsing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <FileText className="h-4 w-4" />
                  )}
                  Loaded File: {fileName}
                </div>
              )}

              {/* Column Guidance Panel */}
              {previewRows.length === 0 && (
                <div className="border border-slate-200 rounded-lg p-4 space-y-2 text-xs leading-relaxed">
                  <div className="flex items-center gap-1.5 text-slate-800 font-semibold text-xs">
                    <Info className="h-3.5 w-3.5 text-primary" />
                    <span>Expected Column Structure & Template Guidance</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-emerald-800 mr-1">Required</span>
                    {COLUMN_GUIDANCE[entityType].required.map((c) => (
                      <span key={c} className="font-mono text-[11px] font-medium bg-emerald-50 text-emerald-800 rounded-md px-2 py-0.5">
                        {c}
                      </span>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-slate-600 mr-1">Optional</span>
                    {COLUMN_GUIDANCE[entityType].optional.map((c) => (
                      <span key={c} className="font-mono text-[11px] font-medium bg-slate-100 text-slate-600 rounded-md px-2 py-0.5">
                        {c}
                      </span>
                    ))}
                  </div>
                  <p className="text-slate-600 pt-1">
                    {COLUMN_GUIDANCE[entityType].description}
                  </p>
                </div>
              )}

              {/* Breakdown & Preview Section */}
              {previewRows.length > 0 && (
                <div className="space-y-4">
                  {/* Metric Counters */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <StatTile label="Ready to Import" value={validRows.length} tone="good" />
                    <StatTile label="Existing in Registry" value={existingDuplicatesCount} tone="neutral" />
                    <StatTile label="Duplicates in File" value={duplicatesInFileCount} tone="neutral" />
                    <StatTile label="Invalid Rows" value={errorsCount} tone="bad" />
                  </div>

                  {/* Filter Tabs & Search */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-1 bg-slate-100 p-[3px] rounded-[10px]">
                      <button type="button" onClick={() => setFilterTab('all')} className={tabClass(filterTab === 'all')}>
                        All ({previewRows.length})
                      </button>
                      <button type="button" onClick={() => setFilterTab('valid')} className={tabClass(filterTab === 'valid')}>
                        Valid ({validRows.length})
                      </button>
                      <button type="button" onClick={() => setFilterTab('duplicates')} className={tabClass(filterTab === 'duplicates')}>
                        Duplicates ({duplicatesInFileCount + existingDuplicatesCount})
                      </button>
                      <button type="button" onClick={() => setFilterTab('errors')} className={tabClass(filterTab === 'errors')}>
                        Errors ({errorsCount})
                      </button>
                    </div>

                    <div className="relative w-52">
                      <Search className="absolute left-3 top-3.5 h-3.5 w-3.5 text-slate-500" />
                      <Input
                        placeholder="Filter preview rows..."
                        aria-label="Filter preview rows"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="pl-8 text-[13px] h-11 rounded-[10px] border-slate-300"
                      />
                    </div>
                  </div>

                  {/* Preview Table */}
                  <div className="border border-slate-200 rounded-lg max-h-60 overflow-y-auto divide-y divide-slate-200 bg-white">
                    {filteredPreviewRows.length === 0 ? (
                      <div className="p-4 text-center text-slate-500 text-xs">
                        No rows match current filter.
                      </div>
                    ) : (
                      filteredPreviewRows.map((row) => {
                        const isValid = row.status === 'valid_new' || row.status === 'valid_update' || row.status === 'valid_link';
                        const isDup = row.status === 'duplicate_file' || row.status === 'duplicate_db';

                        return (
                          <div key={row.rowNumber} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-slate-50">
                            <div className="flex items-start gap-2.5 min-w-0">
                              <span className="font-mono text-[11px] text-slate-500 mt-0.5">
                                #{row.rowNumber}
                              </span>
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono font-bold text-slate-800 text-xs">{row.identifier}</span>
                                  <span className="font-semibold text-slate-800 text-xs truncate">{row.name}</span>
                                  <span className="text-[11px] text-slate-500 truncate">• {row.detail}</span>
                                </div>
                                {row.reason && (
                                  <p
                                    className={`text-[11px] mt-0.5 ${!isValid && !isDup ? 'text-rose-700' : 'text-slate-500'
                                      }`}
                                  >
                                    {row.reason}
                                  </p>
                                )}
                              </div>
                            </div>

                            <span
                              className={`flex-shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${isValid
                                  ? 'bg-emerald-50 text-emerald-800'
                                  : isDup
                                    ? 'bg-slate-100 text-slate-600'
                                    : 'bg-slate-100 text-rose-700'
                                }`}
                            >
                              {row.statusLabel}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <DialogFooter className="px-7 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-row items-center justify-between sm:justify-between sm:space-x-0">
          {importSummary ? (
            <>
              <Button variant="outline" size="sm" onClick={handleReset} className="h-11 px-5 rounded-[10px] border-slate-300 text-[13px] font-semibold">
                Upload Another File
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  handleReset();
                  onOpenChange(false);
                }}
                className="h-11 px-5 rounded-[10px] bg-primary hover:bg-primary-600 text-white text-[13px] font-semibold"
              >
                Done
              </Button>
            </>
          ) : (
            <>
              <p className="text-xs text-slate-600 pr-3">
                {validRows.length > 0
                  ? `${validRows.length} valid record(s) ready to commit. Skipped records will not be modified.`
                  : 'No valid records ready to commit.'}
              </p>
              <div className="flex items-center gap-2.5 flex-shrink-0">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onOpenChange(false)}
                  className="h-11 px-5 rounded-[10px] border-slate-300 text-[13px] font-semibold"
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={validRows.length === 0 || isExecuting}
                  onClick={handleConfirmImport}
                  className="h-11 px-5 rounded-[10px] bg-primary hover:bg-primary-600 text-white gap-2 text-[13px] font-semibold disabled:bg-slate-200 disabled:text-slate-500"
                >
                  {isExecuting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Importing...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-4 w-4" />
                      Import {validRows.length} Valid Record{validRows.length === 1 ? '' : 's'}
                    </>
                  )}
                </Button>
              </div>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}