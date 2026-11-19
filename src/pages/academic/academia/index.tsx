/**
 * BCAMS Academia Page
 */
import React, { useEffect, useState, useCallback } from 'react';
import { Header } from '@/components/layout/header';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { DepartmentsTab } from './departments-tab';
import { PoliciesTab } from './policies-tab';
import { CapturersTab } from './capturers-tab';
import { SessionsProgressionTab } from './sessions-progression-tab';
import { StatCardSkeleton } from '@/components/common/empty-error-states';
import { OfflineNotice } from '@/components/common/offline-notice';
import { api } from '@/api';
import { useAuthStore } from '@/stores/auth-store';
import type { Department, Staff, Student, Policy, AcademicSession } from '@/types';
import {
  Building2, ShieldCheck, Fingerprint, Calendar,
  Sparkles,
} from 'lucide-react';

const TAB_TRIGGER =
  'group gap-2 min-h-11 px-0.5 py-3 -mb-px text-sm font-medium rounded-none shadow-none bg-transparent ' +
  'text-muted-foreground border-b-2 border-transparent ' +
  'data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:text-foreground ' +
  'data-[state=active]:font-semibold data-[state=active]:border-primary';

const TAB_COUNT =
  'text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-semibold ' +
  'group-data-[state=active]:bg-emerald-50 group-data-[state=active]:text-primary';

export function AcademiaPage() {
  const { user } = useAuthStore();
  const [activeTab, setActiveTab] = useState('departments');
  const [isLoading, setIsLoading] = useState(true);

  // Data states
  const [departments, setDepartments] = useState<Department[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [academicSessions, setAcademicSessions] = useState<AcademicSession[]>([]);

  const loadData = useCallback(async () => {
    try {
      const [allDepts, allStaff, allStudents, allPolicies, allSessions] = await Promise.all([
        api.getDepartments(),
        api.getStaff(),
        api.getStudents(),
        api.getPolicies(),
        api.getAcademicSessions(),
      ]);
      setDepartments(allDepts);
      setStaff(allStaff);
      setStudents(allStudents);
      setPolicies(allPolicies);
      setAcademicSessions(allSessions);
    } catch (err) {
      console.error('Failed to load Academia domain data:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  return (
    <div className="flex flex-col min-h-full">
      <Header
        title="Academia"
      />

      <div className="relative flex-1 p-8 space-y-6 overflow-hidden">
        <OfflineNotice message="You are currently offline. Changes to departments, policies, and capturer roles require a live backend connection." />
        <Tabs value={activeTab} onValueChange={setActiveTab} className="relative space-y-6">
          <TabsList className="bg-transparent p-0 h-auto w-full justify-start flex flex-wrap gap-7 rounded-none border-b border-border">
            <TabsTrigger
              value="departments"
              className={TAB_TRIGGER}
            >
              Departments & HODs
              <span className={TAB_COUNT}>
                {departments.length}
              </span>
            </TabsTrigger>

            <TabsTrigger
              value="policies"
              className={TAB_TRIGGER}
            >
              Attendance Policies & Geofence
            </TabsTrigger>

            <TabsTrigger
              value="capturers"
              className={TAB_TRIGGER}
            >
              Session Capturers
              <span className={TAB_COUNT}>
                {students.filter(s => s.captureCapability === 'session_capture').length}
              </span>
            </TabsTrigger>

            <TabsTrigger
              value="sessions_progression"
              className={TAB_TRIGGER}
            >
              Sessions & Progression
            </TabsTrigger>
          </TabsList>

          {isLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <StatCardSkeleton />
              <StatCardSkeleton />
              <StatCardSkeleton />
              <StatCardSkeleton />
            </div>
          ) : (
            <>
              <TabsContent value="departments" className="mt-0 focus-visible:outline-none">
                <DepartmentsTab
                  departments={departments}
                  staff={staff}
                  onRefresh={loadData}
                />
              </TabsContent>

              <TabsContent value="policies" className="mt-0 focus-visible:outline-none">
                <PoliciesTab
                  policies={policies}
                  onRefresh={loadData}
                />
              </TabsContent>

              <TabsContent value="capturers" className="mt-0 focus-visible:outline-none">
                <CapturersTab
                  students={students}
                  departments={departments}
                  onRefresh={loadData}
                />
              </TabsContent>

              <TabsContent value="sessions_progression" className="mt-0 focus-visible:outline-none">
                <SessionsProgressionTab
                  sessions={academicSessions}
                  students={students}
                  onRefresh={loadData}
                />
              </TabsContent>
            </>
          )}
        </Tabs>
      </div>
    </div>
  );
}

export default AcademiaPage;