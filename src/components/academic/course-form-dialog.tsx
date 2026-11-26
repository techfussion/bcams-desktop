/**
 * Course Creation Form Dialog
 * 
 * Zod-validated dialog for establishing new institutional courses.
 */
import React, { useState } from 'react';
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
import { getDepartmentLevels } from '@/lib/department-levels';
import type { Course, Department } from '@/types';

const courseSchema = z.object({
  code: z
    .string()
    .min(3, 'Course code is required')
    .regex(/^[A-Z]{3,4}\s?[0-9]{3,4}[A-Z]?$/i, 'Course code format should be e.g. CSC 301 or CSC 1305'),
  title: z.string().min(3, 'Course title must be at least 3 characters'),
  creditUnits: z.number().int().min(1).max(12),
  departmentId: z.string().min(1, 'Please select a department'),
  level: z.number().int().min(100).max(900),
  semester: z.union([z.literal('1'), z.literal('2'), z.literal('harmattan'), z.literal('rain')]),
  isGeneral: z.boolean().default(false),
});

interface CourseFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  departments: Department[];
  onSubmit: (course: Course) => void | Promise<void>;
}

export function CourseFormDialog({
  open,
  onOpenChange,
  departments,
  onSubmit,
}: CourseFormDialogProps) {
  const [code, setCode] = useState('');
  const [title, setTitle] = useState('');
  const [creditUnits, setCreditUnits] = useState(3);
  const [departmentId, setDepartmentId] = useState(departments[0]?.id || '');
  const initialLevels = getDepartmentLevels(departments.find((d) => d.id === (departments[0]?.id || '')));
  const [level, setLevel] = useState<number>(initialLevels.includes(300) ? 300 : (initialLevels[0] ?? 0));
  const [semester, setSemester] = useState<'1' | '2'>('1');
  const [isGeneral, setIsGeneral] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const selectedDepartment = departments.find((d) => d.id === departmentId);
  const departmentLevels = getDepartmentLevels(selectedDepartment);

  React.useEffect(() => {
    if (!departmentId && departments.length > 0) {
      setDepartmentId(departments[0].id);
    }
  }, [departments, departmentId]);

  React.useEffect(() => {
    if (departmentLevels.length === 0) {
      setLevel(0);
    } else if (!departmentLevels.includes(level)) {
      setLevel(departmentLevels.includes(300) ? 300 : departmentLevels[0]);
    }
  }, [departmentId, departmentLevels.join(',')]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    setIsSubmitting(true);

    try {
      if (selectedDepartment && departmentLevels.length === 0) {
        setErrors({
          level: `Department '${selectedDepartment.name}' has no levels configured. Configure levels in Academia > Departments.`,
        });
        return;
      }

      const validated = courseSchema.parse({
        code: code.trim().toUpperCase(),
        title: title.trim(),
        creditUnits,
        departmentId,
        level,
        semester,
        isGeneral,
      });

      const dept = departments.find((d) => d.id === validated.departmentId);
      if (dept && !departmentLevels.includes(validated.level)) {
        setErrors({
          level: `Level ${validated.level} is not allowed for ${dept.name} (${departmentLevels.join(', ')}).`,
        });
        return;
      }

      const newCourse: Course = {
        id: `crs-${validated.code.replace(/\s+/g, '').toLowerCase()}`,
        code: validated.code,
        title: validated.title,
        creditUnits: validated.creditUnits,
        departmentId: validated.departmentId,
        departmentName: dept?.name || 'Computer Science',
        level: validated.level,
        semester: validated.semester === '2' || validated.semester === 'rain' ? 2 : 1,
        isGeneral: validated.isGeneral,
      };

      await onSubmit(newCourse);
      setCode('');
      setTitle('');
      setIsGeneral(false);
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
        setErrors({ form: err.message || 'Failed to create course' });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[500px]">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <div className="flex items-center gap-2">
              <div>
                <DialogTitle>Add New Course</DialogTitle>
                <DialogDescription className="text-xs">
                  Register a curriculum course with credit weighting and semester assignment.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="space-y-4 py-4 text-xs">
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-1">
                <label className="font-medium text-foreground block mb-1">
                  Course Code *
                </label>
                <Input
                  placeholder="CSC 305"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className={errors.code ? 'border-destructive' : ''}
                />
                {errors.code && (
                  <p className="text-destructive text-[10px] mt-1">
                    {errors.code}
                  </p>
                )}
              </div>

              <div className="col-span-2">
                <label className="font-medium text-foreground block mb-1">
                  Course Title *
                </label>
                <Input
                  placeholder="e.g. Operating Systems Architecture"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className={errors.title ? 'border-destructive' : ''}
                />
                {errors.title && (
                  <p className="text-destructive text-[10px] mt-1">
                    {errors.title}
                  </p>
                )}
              </div>
            </div>

            <div>
              <label className="font-medium text-foreground block mb-1">
                Department *
              </label>
              <Select value={departmentId} onValueChange={setDepartmentId}>
                <SelectTrigger>
                  <SelectValue placeholder="Select Department" />
                </SelectTrigger>
                <SelectContent>
                  {departments.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name} ({d.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="font-medium text-foreground block mb-1">
                  Credit Units
                </label>
                <Select
                  value={String(creditUnits)}
                  onValueChange={(v) => setCreditUnits(Number(v))}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1">1 Unit</SelectItem>
                    <SelectItem value="2">2 Units</SelectItem>
                    <SelectItem value="3">3 Units</SelectItem>
                    <SelectItem value="4">4 Units</SelectItem>
                    <SelectItem value="6">6 Units</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div>
                <label className="font-medium text-foreground block mb-1">
                  Academic Level
                </label>
                <Select
                  value={level ? String(level) : ''}
                  onValueChange={(v) => setLevel(Number(v))}
                  disabled={departmentLevels.length === 0}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={departmentLevels.length === 0 ? 'Levels not configured' : 'Select level'} />
                  </SelectTrigger>
                  <SelectContent>
                    {departmentLevels.map((lvl) => (
                      <SelectItem key={lvl} value={String(lvl)}>
                        {lvl} Level
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {errors.level && (
                  <p className="text-destructive text-[10px] mt-1">
                    {errors.level}
                  </p>
                )}
                {!errors.level && selectedDepartment && departmentLevels.length === 0 && (
                  <p className="text-amber-700 text-[10px] mt-1">
                    Selected department has no configured levels.
                  </p>
                )}
              </div>

              <div>
                <label className="font-medium text-foreground block mb-1">
                  Semester
                </label>
                <Select
                  value={semester}
                  onValueChange={(v) => setSemester(v as '1' | '2')}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1">First Semester</SelectItem>
                    <SelectItem value="2">Second Semester</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex items-start space-x-2.5 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
              <input
                type="checkbox"
                id="isGeneralCourse"
                checked={isGeneral}
                onChange={(e) => setIsGeneral(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-primary focus:ring-primary h-4 w-4"
              />
              <div className="space-y-0.5">
                <label htmlFor="isGeneralCourse" className="text-xs font-semibold text-foreground cursor-pointer">
                  General Institutional Course (GST / Institutional Requirement)
                </label>
                <p className="text-[11px] text-muted-foreground">
                  Mark as an institution-wide general course taken across departments rather than departmental-only.
                </p>
              </div>
            </div>
          </div>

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
              {isSubmitting ? 'Creating...' : 'Create Course'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
