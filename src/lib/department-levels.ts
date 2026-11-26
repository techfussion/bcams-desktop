import type { Department } from '@/types';

export const ALLOWED_FINAL_LEVEL_OPTIONS = [100, 200, 300, 400, 500, 600, 700, 800, 900] as const;

export function isValidAcademicLevel(level: unknown): level is number {
  return (
    typeof level === 'number' &&
    Number.isInteger(level) &&
    level >= 100 &&
    level <= 900 &&
    level % 100 === 0
  );
}

/**
 * Single shared helper for deriving academic levels from a department's finalLevel
 * (runs from 100 up to finalLevel in steps of 100).
 */
export function computeDepartmentLevels(finalLevel: number): number[] {
  if (!isValidAcademicLevel(finalLevel)) {
    return [];
  }
  const levels: number[] = [];
  for (let lvl = 100; lvl <= finalLevel; lvl += 100) {
    levels.push(lvl);
  }
  return levels;
}

/**
 * Resolves configured levels for a department. Returns [] when unconfigured (no silent fallback).
 */
export function getDepartmentLevels(
  dept: Pick<Department, 'finalLevel' | 'levels'> | null | undefined,
): number[] {
  if (!dept) return [];
  if (typeof dept.finalLevel === 'number' && isValidAcademicLevel(dept.finalLevel)) {
    return computeDepartmentLevels(dept.finalLevel);
  }
  if (Array.isArray(dept.levels) && dept.levels.length > 0) {
    return Array.from(new Set(dept.levels.filter(isValidAcademicLevel))).sort((a, b) => a - b);
  }
  return [];
}

export function hasConfiguredDepartmentLevels(
  dept: Pick<Department, 'finalLevel' | 'levels'> | null | undefined,
): boolean {
  return getDepartmentLevels(dept).length > 0;
}

/**
 * Resolves sorted unique academic levels across the selected department (or all departments).
 */
export function getScopedAvailableLevels(
  departments: Pick<Department, 'id' | 'finalLevel' | 'levels'>[],
  selectedDepartmentId?: string | null,
): number[] {
  const scoped =
    selectedDepartmentId && selectedDepartmentId !== 'all'
      ? departments.filter((d) => d.id === selectedDepartmentId)
      : departments;

  const set = new Set<number>();
  for (const dept of scoped) {
    for (const lvl of getDepartmentLevels(dept)) {
      set.add(lvl);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

export function formatDepartmentLevelsSummary(
  dept: Pick<Department, 'finalLevel' | 'levels'> | null | undefined,
): string {
  const levels = getDepartmentLevels(dept);
  if (levels.length === 0) {
    return 'Levels not configured';
  }
  return levels.map((l) => `${l}L`).join(', ');
}

