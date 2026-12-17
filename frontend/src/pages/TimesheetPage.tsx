import { useState, useRef, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { format, eachDayOfInterval, isWeekend, eachDayOfInterval as eachDay, parseISO } from 'date-fns';
import api from '../lib/api';
import toast from 'react-hot-toast';
import { useAuthStore } from '../store/auth.store';
import { MANAGEMENT_ROLES, hasRole } from '../lib/roles';
import {
  dayOf, ENTRY_TYPE_LABELS, formatPeriod, isDayFrozen, isWeekPending, refreshTimesheets, shiftDay, timesheetStatus, todayKey,
} from '../lib/timesheet';
import {
  PlusIcon, TrashIcon, PaperAirplaneIcon,
  ClipboardDocumentListIcon, LockClosedIcon,
  ChevronLeftIcon, ChevronRightIcon, ArrowUturnLeftIcon,
  PencilIcon, CheckIcon, XMarkIcon, ChevronDownIcon,
} from '@heroicons/react/24/outline';
import clsx from 'clsx';
import GridTimesheetView from '../components/GridTimesheetView';

// Fallback list used while API loads or if org has no categories yet
const DEFAULT_CATEGORIES = [
  'Deliverables', 'Project Management', 'Software Development',
  'Self Development', 'Project Support', 'Project Implementation', 'Other',
];

const DAY_STATUS_CONFIG: Record<string, { label: string; cls: string }> = {
  SUBMITTED: { label: 'Pending Approval', cls: 'bg-blue-50 text-blue-700 border border-blue-200' },
  APPROVED:  { label: 'Approved',         cls: 'bg-green-50 text-green-700 border border-green-200' },
  REJECTED:  { label: 'Rejected',         cls: 'bg-red-50 text-red-700 border border-red-200' },
  WITHDRAWN: { label: 'Withdrawn',        cls: 'bg-gray-50 text-gray-500 border border-gray-200' },
};

interface DaySubmission {
  id: string;
  date: string;
  status: 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';
  comments?: string;
}

interface Project {
  id: string;
  name: string;
  billable?: boolean;
  tasks?: { id: string; name: string; isBillable: boolean }[];
}

interface EntryFormValues {
  projectId: string;
  taskId: string;
  description: string;
  category: string;
  hours: number;
  isBillable: boolean;
  entryType: string;
}

const hoursRules = {
  required: 'Hours are required',
  min: { value: 0.25, message: 'Minimum 0.25h (quarter-hour increments)' },
  max: { value: 24, message: 'Maximum 24 hours per day' },
};

const descriptionRules = { validate: (v: string) => !!v?.trim() || 'Description is required' };

// Confirmation modal component
function ConfirmModal({ message, onConfirm, onCancel, confirmLabel = 'Confirm', danger = false }: {
  message: string; onConfirm: () => void; onCancel: () => void;
  confirmLabel?: string; danger?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-sm p-6 space-y-4">
        <p className="text-gray-800 font-medium">{message}</p>
        <div className="flex justify-end gap-2">
          <button onClick={onCancel} className="btn-secondary btn-sm">Cancel</button>
          <button onClick={onConfirm} className={danger ? 'btn-danger btn-sm' : 'btn-primary btn-sm'}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}

// Confirmation dialog hook — uses state-driven modal instead of window.confirm
function useConfirm() {
  const [state, setState] = useState<{ message: string; resolve: (v: boolean) => void; danger?: boolean; confirmLabel?: string } | null>(null);
  const confirm = (message: string, opts?: { danger?: boolean; confirmLabel?: string }): Promise<boolean> =>
    new Promise(resolve => setState({ message, resolve, ...opts }));
  const modal = state ? (
    <ConfirmModal
      message={state.message}
      danger={state.danger}
      confirmLabel={state.confirmLabel}
      onConfirm={() => { state.resolve(true); setState(null); }}
      onCancel={() => { state.resolve(false); setState(null); }}
    />
  ) : null;
  return { confirm, modal };
}

export default function TimesheetPage() {
  const { id } = useParams<{ id: string }>();
  const currentUser = useAuthStore(s => s.user);
  const qc = useQueryClient();
  const { confirm, modal: confirmModal } = useConfirm();
  const [addingDay, setAddingDay] = useState<string | null>(null);
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [weekDate, setWeekDate] = useState(todayKey);
  const [logMode, setLogMode] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [showModeDropdown, setShowModeDropdown] = useState(false);
  const modeDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (modeDropdownRef.current && !modeDropdownRef.current.contains(e.target as Node)) {
        setShowModeDropdown(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const isCurrent = id === 'current' || !id;
  const url = isCurrent
    ? `/timesheets/current?week=${weekDate}`
    : `/timesheets/${id}`;

  const { data: timesheet, isLoading } = useQuery({
    queryKey: ['timesheet', id, weekDate],
    queryFn: () => api.get(url).then(r => r.data),
  });

  const { data: projects } = useQuery({
    queryKey: ['projects'],
    queryFn: () => api.get('/projects?limit=100').then(r => r.data.projects),
  });

  const { data: workCategories } = useQuery({
    queryKey: ['work-categories'],
    queryFn: () => api.get('/timesheets/work-categories').then(r => r.data as { id: string; name: string }[]),
    staleTime: 5 * 60 * 1000,
  });
  const entryCategories = workCategories?.length ? workCategories.map(c => c.name) : DEFAULT_CATEGORIES;

  // Fetch approved leave for leave-day indicators
  const { data: leaveData } = useQuery({
    queryKey: ['leave-week', timesheet?.periodStart, timesheet?.periodEnd],
    queryFn: () => timesheet
      ? api.get('/leave', {
          params: {
            startDate: timesheet.periodStart,
            endDate: timesheet.periodEnd,
          },
        }).then(r => r.data).catch(() => ({ requests: [] }))
      : Promise.resolve({ requests: [] }),
    enabled: !!timesheet,
  });

  const approvedLeaveDays = new Map<string, { leaveType: string; dayType: string }>();
  const leaveRequests: Array<{ startDate: string; endDate: string; leaveType: string; status: string; dayType?: string }> =
    leaveData?.requests || [];
  leaveRequests
    .filter(l => l.status === 'APPROVED')
    .forEach(l => {
      eachDay({ start: parseISO(l.startDate.slice(0, 10)), end: parseISO(l.endDate.slice(0, 10)) })
        .forEach(d => approvedLeaveDays.set(format(d, 'yyyy-MM-dd'), { leaveType: l.leaveType, dayType: l.dayType || 'FULL_DAY' }));
    });

  const invalidate = () => refreshTimesheets(qc);

  // A week has no timesheet until something is added to it
  const ensureTimesheet = async (): Promise<string> =>
    timesheet.id ?? (await api.post('/timesheets', { date: dayOf(timesheet.periodStart) })).data.id;

  const reopenTimesheet = useMutation({
    mutationFn: (reason: string) => api.post(`/approvals/timesheets/${timesheet?.id}/reopen`, { reason }),
    onSuccess: () => {
      toast.success('Timesheet reopened');
      qc.invalidateQueries({ queryKey: ['timesheet'] });
    },
    onError: (e: unknown) => toast.error((e as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Could not reopen'),
  });

  const submitTimesheet = useMutation({
    mutationFn: () => api.post(`/timesheets/${timesheet?.id}/submit`),
    onSuccess: () => { toast.success('Timesheet submitted for approval!'); invalidate(); },
    onError: (e: unknown) => toast.error((e as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Failed'),
  });

  const withdrawTimesheet = useMutation({
    mutationFn: () => api.post(`/timesheets/${timesheet?.id}/withdraw`),
    onSuccess: () => { toast.success('Timesheet withdrawn'); invalidate(); },
    onError: (e: unknown) => toast.error((e as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Failed'),
  });

  const copyPrevMutation = useMutation({
    mutationFn: async () => api.post(`/timesheets/${await ensureTimesheet()}/copy-previous`),
    onSuccess: () => { toast.success('Previous week copied, up to today'); invalidate(); },
    onError: (e: unknown) => toast.error((e as { response?: { data?: { message?: string } } })?.response?.data?.message || 'No previous timesheet'),
  });

  const deleteEntry = useMutation({
    mutationFn: (entryId: string) => api.delete(`/timesheets/${timesheet?.id}/entries/${entryId}`),
    onSuccess: () => { toast.success('Entry removed'); invalidate(); },
    onError: (e: unknown) => toast.error((e as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Failed'),
  });

  const updateEntry = useMutation({
    mutationFn: ({ entryId, data }: { entryId: string; data: Partial<EntryFormValues> }) =>
      api.put(`/timesheets/${timesheet?.id}/entries/${entryId}`, data),
    onSuccess: () => { toast.success('Entry updated'); setEditingEntryId(null); invalidate(); },
    onError: (e: unknown) => toast.error((e as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Failed'),
  });

  const submitDay = useMutation({
    mutationFn: (date: string) => api.post(`/timesheets/${timesheet?.id}/days/${date}/submit`),
    onSuccess: () => { toast.success('Day submitted for approval!'); invalidate(); },
    onError: (e: unknown) => toast.error((e as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Failed'),
  });

  const withdrawDay = useMutation({
    mutationFn: (date: string) => api.post(`/timesheets/${timesheet?.id}/days/${date}/withdraw`),
    onSuccess: () => { toast.success('Submission withdrawn'); invalidate(); },
    onError: (e: unknown) => toast.error((e as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Failed'),
  });

  // Bulk submit: submit all draft days that have entries
  const submitAllDraftDays = async () => {
    if (!timesheet) return;
    const draftDays = days.filter(day => {
      const dateKey = format(day, 'yyyy-MM-dd');
      const entries = getEntriesForDay(day);
      return entries.length > 0 && dateKey <= todayKey() && !isDayFrozen(timesheet, dateKey) && !isWeekend(day);
    });
    if (!draftDays.length) { toast('No draft days to submit'); return; }
    const ok = await confirm(`Submit all ${draftDays.length} draft day(s) for approval?`, { confirmLabel: 'Submit' });
    if (!ok) return;
    let submitted = 0;
    for (const day of draftDays) {
      await api.post(`/timesheets/${timesheet.id}/days/${format(day, 'yyyy-MM-dd')}/submit`)
        .then(() => { submitted++; })
        .catch(e => toast.error(`${format(day, 'EEE, MMM d')}: ${e?.response?.data?.message || 'Failed'}`));
    }
    if (submitted > 0) toast.success(`${submitted} day(s) submitted!`);
    invalidate();
  };

  const handleDeleteEntry = async (entryId: string) => {
    const ok = await confirm('Delete this time entry? This cannot be undone.', { danger: true, confirmLabel: 'Delete' });
    if (ok) deleteEntry.mutate(entryId);
  };

  if (isLoading) return <div className="flex items-center justify-center h-64"><div className="h-8 w-8 border-2 border-primary-600 border-t-transparent rounded-full animate-spin" /></div>;
  if (!timesheet) return <div className="card text-center py-12 text-gray-500">Timesheet not found</div>;

  const firstDay = dayOf(timesheet.periodStart);
  const lastDay = dayOf(timesheet.periodEnd);
  const today = todayKey();
  const isThisWeek = firstDay <= today && lastDay >= today;
  const goTo = (day: string) => { setWeekDate(day); setAddingDay(null); setEditingEntryId(null); };
  const isOwner = timesheet.userId === currentUser?.id;

  const days = eachDayOfInterval({ start: parseISO(firstDay), end: parseISO(lastDay) });
  const timesheetLocked = timesheet.status === 'LOCKED';

  const daySubmissions: DaySubmission[] = timesheet.daySubmissions || [];
  const statusConfig = timesheetStatus(timesheet.displayStatus);
  const weekPending = isWeekPending(timesheet);
  const canSubmitWeek = isOwner && !weekPending && !['LOCKED', 'APPROVED'].includes(timesheet.status) && (timesheet.totalHours || 0) > 0;
  const canCopy = isOwner && !weekPending && !timesheetLocked;

  const getDaySubmission = (date: Date): DaySubmission | undefined =>
    daySubmissions.find(ds => dayOf(ds.date) === format(date, 'yyyy-MM-dd'));

  const getEntriesForDay = (date: Date) =>
    (timesheet.entries || []).filter((e: { date: string }) => dayOf(e.date) === format(date, 'yyyy-MM-dd'));

  const loggedDays = new Set((timesheet.entries || []).map((e: { date: string }) => dayOf(e.date)));
  const weekApproved = timesheetLocked || timesheet.approvals?.some((a: { status: string }) => a.status === 'APPROVED');
  // A day with no entries has nothing to approve, so an old submission isn't shown for it
  const statusOfDay = (day: string): string | undefined => {
    if (!loggedDays.has(day)) return undefined;
    if (weekApproved) return 'APPROVED';
    if (weekPending) return 'SUBMITTED';
    return daySubmissions.find(ds => dayOf(ds.date) === day)?.status;
  };
  const dayStatuses = days.map(d => statusOfDay(format(d, 'yyyy-MM-dd')));
  const totalDaysSubmitted = dayStatuses.filter(s => s === 'SUBMITTED').length;
  const totalDaysApproved  = dayStatuses.filter(s => s === 'APPROVED').length;

  const hasDraftDaysToSubmit = isOwner && days.some(day => {
    const dateKey = format(day, 'yyyy-MM-dd');
    return loggedDays.has(dateKey) && dateKey <= today && !isDayFrozen(timesheet, dateKey) && !isWeekend(day);
  });

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Header */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">My Timesheet</h1>
          {isCurrent ? (
            <div className="flex items-center gap-2 mt-1">
              <button onClick={() => goTo(shiftDay(firstDay, -1))} className="p-1 rounded hover:bg-gray-100 text-gray-500" aria-label="Previous week" title="Previous week">
                <ChevronLeftIcon className="h-4 w-4" aria-hidden="true" />
              </button>
              <span className="text-gray-500 text-sm">
                {formatPeriod(timesheet.periodStart, timesheet.periodEnd)}
                {isThisWeek && <span className="ml-1.5 text-xs text-primary-600 font-medium">(This week)</span>}
              </span>
              {/* Only allow navigating to past weeks — future weeks are disallowed (#23) */}
              <button
                onClick={() => goTo(shiftDay(lastDay, 1))}
                disabled={lastDay >= today}
                className="p-1 rounded hover:bg-gray-100 text-gray-500 disabled:opacity-30 disabled:cursor-not-allowed"
                title={lastDay >= today ? 'Cannot add entries to future weeks' : 'Next week'}
              >
                <ChevronRightIcon className="h-4 w-4" />
              </button>
              {!isThisWeek && (
                <button onClick={() => goTo(today)} className="text-xs text-primary-600 underline">Today</button>
              )}
            </div>
          ) : (
            <p className="text-gray-500 text-sm mt-1">
              {formatPeriod(timesheet.periodStart, timesheet.periodEnd)}
            </p>
          )}
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          {/* Log mode switcher */}
          <div className="relative" ref={modeDropdownRef}>
            <button
              onClick={() => setShowModeDropdown(v => !v)}
              className="btn-secondary flex items-center gap-1.5"
            >
              {logMode === 'daily' ? 'Daily Log' : logMode === 'weekly' ? 'Weekly Log' : 'Monthly Log'}
              <ChevronDownIcon className="h-4 w-4" />
            </button>
            {showModeDropdown && (
              <div className="absolute right-0 mt-1 w-40 bg-white border border-gray-200 rounded-xl shadow-lg z-20 py-1">
                {(['daily', 'weekly', 'monthly'] as const).map(m => (
                  <button
                    key={m}
                    onClick={() => { setLogMode(m); setShowModeDropdown(false); }}
                    className={clsx('w-full text-left px-4 py-2 text-sm hover:bg-gray-50', logMode === m && 'text-blue-600 font-medium')}
                  >
                    {m === 'daily' ? 'Daily Log' : m === 'weekly' ? 'Weekly Log' : 'Monthly Log'}
                  </button>
                ))}
              </div>
            )}
          </div>

          <span className={statusConfig.cls}>{statusConfig.label}</span>
          {canSubmitWeek && (
            <button
              onClick={async () => {
                const ok = await confirm('Submit this entire timesheet for approval?', { confirmLabel: 'Submit' });
                if (ok) submitTimesheet.mutate();
              }}
              disabled={submitTimesheet.isPending}
              className="btn-primary"
            >
              <PaperAirplaneIcon className="h-4 w-4" /> {timesheet.status === 'REJECTED' ? 'Resubmit Timesheet' : 'Submit Timesheet'}
            </button>
          )}
          {isOwner && weekPending && (
            <button onClick={() => withdrawTimesheet.mutate()} disabled={withdrawTimesheet.isPending} className="btn-secondary">
              <ArrowUturnLeftIcon className="h-4 w-4" /> Withdraw Timesheet
            </button>
          )}
          {hasDraftDaysToSubmit && (
            <button onClick={submitAllDraftDays} className="btn-secondary">
              <PaperAirplaneIcon className="h-4 w-4" /> Submit Days
            </button>
          )}
          {canCopy && (
            <button onClick={() => copyPrevMutation.mutate()} disabled={copyPrevMutation.isPending} className="btn-secondary">
              <ClipboardDocumentListIcon className="h-4 w-4" /> Copy Previous Week
            </button>
          )}
          {timesheet.status === 'LOCKED' && <LockClosedIcon className="h-5 w-5 text-gray-400" />}
        </div>
      </div>

      {/* Summary Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {[
          { label: 'Total Hours', value: `${timesheet.totalHours.toFixed(2)}h` },
          { label: 'Billable', value: `${timesheet.billableHours.toFixed(2)}h` },
          { label: 'Pending Approval', value: `${totalDaysSubmitted} day${totalDaysSubmitted !== 1 ? 's' : ''}`, highlight: totalDaysSubmitted > 0 },
          { label: 'Approved Days', value: `${totalDaysApproved} day${totalDaysApproved !== 1 ? 's' : ''}`, success: totalDaysApproved > 0 },
        ].map(s => (
          <div key={s.label} className="card text-center py-4">
            <p className={clsx('text-2xl font-bold', s.highlight ? 'text-blue-600' : s.success ? 'text-green-600' : 'text-gray-900')}>{s.value}</p>
            <p className="text-xs text-gray-500 mt-1">{s.label}</p>
          </div>
        ))}
      </div>

      {/* Approval Info (week-level) */}
      {timesheet.approvals?.length > 0 && loggedDays.size > 0 && (
        <div className="card">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-semibold text-gray-900">Week Approval Status</h3>
            {id && timesheet.status === 'APPROVED' && timesheet.userId !== currentUser?.id && hasRole(currentUser?.role, MANAGEMENT_ROLES) && (
              <button
                onClick={() => {
                  const reason = window.prompt('Why does this timesheet need correcting? The employee will see this.');
                  if (reason?.trim()) reopenTimesheet.mutate(reason.trim());
                }}
                disabled={reopenTimesheet.isPending}
                className="btn-secondary btn-sm"
              >
                Reopen for correction
              </button>
            )}
          </div>
          <div className="space-y-2">
            {timesheet.approvals.map((a: Record<string, unknown>) => (
              <div key={a.id as string} className="flex items-center justify-between py-2 border-b last:border-0">
                <div>
                  <p className="text-sm font-medium">{(a.approver as { firstName: string; lastName: string })?.firstName} {(a.approver as { firstName: string; lastName: string })?.lastName}</p>
                  {!!a.comments && <p className="text-xs text-gray-500 mt-0.5">"{a.comments as string}"</p>}
                </div>
                <span className={a.status === 'APPROVED' ? 'badge-green' : a.status === 'REJECTED' ? 'badge-red' : 'badge-yellow'}>
                  {a.status as string}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Grid view (weekly / monthly) */}
      {(logMode === 'weekly' || logMode === 'monthly') && (
        <div className="card">
          <GridTimesheetView
            mode={logMode}
            projects={projects || []}
            periodStart={timesheet.periodStart}
            periodEnd={timesheet.periodEnd}
          />
        </div>
      )}

      {/* Daily Entries */}
      {logMode === 'daily' && (<div className="card p-0 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <h3 className="font-semibold text-gray-900">Time Entries</h3>
          <span className="text-sm text-gray-500">{timesheet.entries?.length || 0} entries</span>
        </div>

        <div className="divide-y divide-gray-100">
          {days.map(day => {
            const entries = getEntriesForDay(day);
            const dayTotal = entries.reduce((s: number, e: { hours: number }) => s + e.hours, 0);
            const isWknd = isWeekend(day);
            const dateKey = format(day, 'yyyy-MM-dd');
            const isAdding = addingDay === dateKey;
            const daySub = getDaySubmission(day);
            const effectiveDayStatus = statusOfDay(dateKey);
            const isDayApproved  = effectiveDayStatus === 'APPROVED';
            const isDaySubmitted = effectiveDayStatus === 'SUBMITTED';
            const isDayRejected  = effectiveDayStatus === 'REJECTED';
            const leaveInfo      = approvedLeaveDays.get(dateKey);
            const isLeaveDay     = !!leaveInfo;
            const isHalfDay      = leaveInfo?.dayType === 'HALF_DAY';

            // Submitted and approved days can't change; a day nobody has submitted stays open
            const isFuture = dateKey > today;
            const dayEditable = isOwner && !isDayFrozen(timesheet, dateKey);

            return (
              <div
                key={day.toISOString()}
                data-date={dateKey}
                className={clsx(
                  'px-6 py-4',
                  isWknd && 'bg-gray-50',
                  isDayApproved && 'bg-green-50/40',
                  isLeaveDay && !isHalfDay && !isDayApproved && 'bg-orange-50/40',
                  isHalfDay && !isDayApproved && 'bg-yellow-50/40',
                )}
              >
                <div className="flex items-center justify-between mb-2 gap-2 flex-wrap">
                  <div className="flex items-center gap-3">
                    <div className={clsx('text-center w-10', (isFuture || isWknd) && !isDayApproved && 'opacity-50')}>
                      <p className="text-xs text-gray-500">{format(day, 'EEE')}</p>
                      <p className={clsx('text-lg font-bold', isDayApproved ? 'text-green-700' : isHalfDay ? 'text-yellow-600' : isLeaveDay ? 'text-orange-600' : 'text-gray-900')}>{format(day, 'd')}</p>
                    </div>
                    {dayTotal > 0 && (
                      <span className={clsx('text-sm font-semibold', dayTotal >= 8 ? 'text-green-600' : 'text-orange-600')}>
                        {dayTotal.toFixed(2)}h
                      </span>
                    )}
                    {/* Leave indicator */}
                    {isLeaveDay && (
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium border ${isHalfDay ? 'bg-yellow-100 text-yellow-700 border-yellow-200' : 'bg-orange-100 text-orange-700 border-orange-200'}`}>
                        {isHalfDay ? '½ Half-Day Leave' : '🏖 Full-Day Leave'}
                      </span>
                    )}
                    {/* Day status badge */}
                    {effectiveDayStatus && (
                      <span className={clsx('text-xs px-2 py-0.5 rounded-full font-medium', DAY_STATUS_CONFIG[effectiveDayStatus]?.cls)}>
                        {DAY_STATUS_CONFIG[effectiveDayStatus]?.label}
                      </span>
                    )}
                    {isDayRejected && daySub?.comments && (
                      <span className="text-xs text-red-600 italic">"{daySub.comments}"</span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 flex-shrink-0">
                    {dayEditable && !isFuture && entries.length > 0 && (
                      <button
                        onClick={async () => {
                          const ok = await confirm(
                            `Submit ${format(day, 'EEEE, MMM d')} for approval? You can withdraw it later if needed.`,
                            { confirmLabel: 'Submit Day' }
                          );
                          if (ok) submitDay.mutate(dateKey);
                        }}
                        disabled={submitDay.isPending}
                        className="btn-primary btn-sm"
                        title="Submit this day for approval"
                      >
                        <PaperAirplaneIcon className="h-3.5 w-3.5" />
                        {isDayRejected ? 'Resubmit' : 'Submit Day'}
                      </button>
                    )}
                    {isOwner && isDaySubmitted && !weekPending && (
                      <button
                        onClick={() => withdrawDay.mutate(dateKey)}
                        disabled={withdrawDay.isPending}
                        className="btn-secondary btn-sm"
                        title="Withdraw submission"
                      >
                        <ArrowUturnLeftIcon className="h-3.5 w-3.5" /> Withdraw
                      </button>
                    )}
                    {dayEditable && !isFuture && !isAdding && editingEntryId === null && (
                      <button
                        onClick={() => setAddingDay(dateKey)}
                        className="btn-secondary btn-sm"
                      >
                        <PlusIcon className="h-3.5 w-3.5" /> Add Entry
                      </button>
                    )}
                    {isDayApproved && (
                      <LockClosedIcon className="h-4 w-4 text-green-500" title="Day approved — locked" />
                    )}
                  </div>
                </div>

                {/* Entries list */}
                {entries.map((entry: Record<string, unknown>) => (
                  <div key={entry.id as string} className="mb-2">
                    {editingEntryId === entry.id ? (
                      <EditEntryForm
                        entry={entry}
                        projects={projects || []}
                        categories={entryCategories}
                        onSave={(data) => updateEntry.mutate({ entryId: entry.id as string, data })}
                        onCancel={() => setEditingEntryId(null)}
                        isLoading={updateEntry.isPending}
                      />
                    ) : (
                      <div className="flex items-start gap-3 group">
                        <div className="flex-1 bg-gray-50 rounded-lg px-3 py-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-medium text-gray-900 break-words">
                                {(entry.project as { name: string })?.name || 'General'}
                                {(entry.task as { name: string })?.name && <span className="text-gray-500"> · {(entry.task as { name: string }).name}</span>}
                              </p>
                              {!!(entry.category) && (
                                <p className="text-xs text-primary-600 font-medium mt-0.5">{entry.category as string}</p>
                              )}
                              {!!entry.description && (
                                <p className="text-xs text-gray-500 break-words whitespace-pre-wrap mt-0.5">{entry.description as string}</p>
                              )}
                            </div>
                            <div className="flex items-center gap-2 flex-shrink-0 ml-2">
                              <span className={clsx('text-xs', entry.entryType === 'REGULAR' ? 'badge-gray' : 'badge-purple')}>
                                {ENTRY_TYPE_LABELS[entry.entryType as string] || (entry.entryType as string)}
                              </span>
                              {!!entry.isBillable && <span className="badge-green text-xs">Billable</span>}
                              <span className="font-semibold text-gray-900">{(entry.hours as number).toFixed(2)}h</span>
                            </div>
                          </div>
                        </div>
                        {dayEditable && (
                          <div className="flex flex-col gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            <button
                              onClick={() => { setEditingEntryId(entry.id as string); setAddingDay(null); }}
                              className="p-1.5 rounded text-gray-400 hover:bg-blue-50 hover:text-blue-600"
                              title="Edit entry"
                            >
                              <PencilIcon className="h-4 w-4" />
                            </button>
                            <button
                              onClick={() => handleDeleteEntry(entry.id as string)}
                              className="p-1.5 rounded text-red-400 hover:bg-red-50 hover:text-red-600"
                              title="Delete entry"
                            >
                              <TrashIcon className="h-4 w-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}

                {isAdding && (
                  <div className="mt-2">
                    <AddEntryForm
                      ensureTimesheet={ensureTimesheet}
                      date={dateKey}
                      projects={projects || []}
                      categories={entryCategories}
                      onDone={() => { setAddingDay(null); invalidate(); }}
                      onCancel={() => setAddingDay(null)}
                    />
                  </div>
                )}

                {entries.length === 0 && !isAdding && !isWknd && !isLeaveDay && (
                  <p className="text-xs text-gray-400 pl-2">No entries</p>
                )}
                {entries.length === 0 && !isAdding && isLeaveDay && (
                  <p className="text-xs text-orange-400 pl-2">Leave day — no timesheet entries required</p>
                )}
              </div>
            );
          })}
        </div>
      </div>)}

      {/* Help text */}
      <div className="text-xs text-gray-400 space-y-0.5">
        <p>• Add time entries to each day, then click <strong>Submit Day</strong> or <strong>Submit Timesheet</strong> to send for approval.</p>
        <p>• Hover over an entry to reveal edit and delete buttons.</p>
        <p>• Click <strong>Withdraw</strong> to cancel a pending submission and make changes.</p>
        <p>• Hours are tracked to 2 decimal places in 0.25 increments.</p>
      </div>

      {confirmModal}
    </div>
  );
}

/* ─── Edit Entry Form ─────────────────────────────────────────────────────── */
function EditEntryForm({
  entry, projects, categories, onSave, onCancel, isLoading,
}: {
  entry: Record<string, unknown>;
  projects: Project[];
  categories: string[];
  onSave: (data: Partial<EntryFormValues>) => void;
  onCancel: () => void;
  isLoading: boolean;
}) {
  const { register, handleSubmit, watch, setValue, formState: { errors } } = useForm<EntryFormValues>({
    defaultValues: {
      projectId: (entry.project as { id: string })?.id || '',
      taskId: (entry.task as { id: string })?.id || '',
      description: (entry.description as string) || '',
      category: (entry.category as string) || '',
      hours: entry.hours as number,
      isBillable: entry.isBillable as boolean,
      entryType: (entry.entryType as string) || 'REGULAR',
    },
  });

  const selectedProject = projects.find(p => p.id === watch('projectId'));

  // Auto-set billable from task (#14)
  const handleTaskChange = (taskId: string) => {
    const task = selectedProject?.tasks?.find(t => t.id === taskId);
    if (task) setValue('isBillable', task.isBillable);
    else if (selectedProject) setValue('isBillable', selectedProject.billable ?? true);
  };

  return (
    <form
      onSubmit={handleSubmit(data => onSave({
        ...data,
        projectId: data.projectId || undefined,
        taskId: data.taskId || undefined,
        hours: Number(data.hours),
      }))}
      className="bg-white border border-blue-200 rounded-xl p-4 space-y-3"
    >
      <p className="text-xs font-semibold text-blue-700 mb-1">Editing Entry</p>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label">Category *</label>
          <select {...register('category', { required: 'Category is required' })} className={`input ${errors.category ? 'input-error' : ''}`}>
            <option value="">Select category…</option>
            {categories.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          {errors.category && <p className="text-xs text-red-500 mt-0.5">{errors.category.message}</p>}
        </div>
        <div>
          <label className="label">Hours *</label>
          <input
            {...register('hours', hoursRules)}
            type="number" step="0.25"
            className={`input ${errors.hours ? 'input-error' : ''}`}
          />
          {errors.hours && <p className="text-xs text-red-500 mt-0.5">{errors.hours.message}</p>}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label">Project *</label>
          <select {...register('projectId', { required: 'Project is required' })} className={`input ${errors.projectId ? 'input-error' : ''}`}>
            <option value="">Select project…</option>
            {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {errors.projectId && <p className="text-xs text-red-500 mt-0.5">{errors.projectId.message}</p>}
        </div>
        <div>
          <label className="label">Task *</label>
          <select
            {...register('taskId', { required: 'Task is required' })}
            className={`input ${errors.taskId ? 'input-error' : ''}`}
            disabled={!selectedProject?.tasks?.length}
            onChange={e => { register('taskId').onChange(e); handleTaskChange(e.target.value); }}
          >
            <option value="">Select task…</option>
            {(selectedProject?.tasks || []).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          {errors.taskId && <p className="text-xs text-red-500 mt-0.5">{errors.taskId.message}</p>}
        </div>
      </div>
      <div>
        <label className="label">Description *</label>
        <textarea {...register('description', descriptionRules)} className={`input ${errors.description ? 'input-error' : ''}`} rows={2} placeholder="What did you work on?" />
        {errors.description && <p className="text-xs text-red-500 mt-0.5">{errors.description.message}</p>}
      </div>
      <div className="flex items-center gap-4">
        <label className="flex items-center gap-2 cursor-pointer">
          <input {...register('isBillable')} type="checkbox" className="rounded" />
          <span className="text-sm">Billable</span>
        </label>
        <select {...register('entryType')} className="input w-auto">
          <option value="REGULAR">Regular</option>
          <option value="OVERTIME">Overtime</option>
          <option value="COMP_OFF">Comp Off</option>
          <option value="ON_CALL">On Call</option>
        </select>
        <div className="flex-1" />
        <button type="button" onClick={onCancel} className="btn-secondary btn-sm">
          <XMarkIcon className="h-3.5 w-3.5" /> Cancel
        </button>
        <button type="submit" disabled={isLoading} className="btn-primary btn-sm">
          <CheckIcon className="h-3.5 w-3.5" /> {isLoading ? 'Saving...' : 'Save'}
        </button>
      </div>
    </form>
  );
}

/* ─── Add Entry Form ──────────────────────────────────────────────────────── */
function AddEntryForm({ ensureTimesheet, date, projects, categories, onDone, onCancel }: {
  ensureTimesheet: () => Promise<string>; date: string; projects: Project[]; categories: string[];
  onDone: () => void; onCancel: () => void;
}) {
  const { register, handleSubmit, watch, setValue, formState: { errors } } = useForm<EntryFormValues>({
    defaultValues: { projectId: '', taskId: '', description: '', category: '', hours: 8, isBillable: true, entryType: 'REGULAR' },
  });
  const [isLoading, setIsLoading] = useState(false);
  const selectedProject = projects.find(p => p.id === watch('projectId'));

  // Auto-set billable from project when project changes (#14)
  const handleProjectChange = (projectId: string) => {
    const proj = projects.find(p => p.id === projectId);
    if (proj) setValue('isBillable', proj.billable ?? true);
    setValue('taskId', '');
  };

  // Auto-set billable from task (#14)
  const handleTaskChange = (taskId: string) => {
    const task = selectedProject?.tasks?.find(t => t.id === taskId);
    if (task) setValue('isBillable', task.isBillable);
  };

  const onSubmit = async (data: EntryFormValues) => {
    setIsLoading(true);
    try {
      await api.post(`/timesheets/${await ensureTimesheet()}/entries`, [{
        ...data,
        projectId: data.projectId || undefined,
        taskId: data.taskId || undefined,
        category: data.category || undefined,
        date,
        hours: Number(data.hours),
      }]);
      onDone();
    } catch (e: unknown) {
      toast.error((e as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Failed to add entry');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="bg-white border border-gray-200 rounded-xl p-4 space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label">Category *</label>
          <select {...register('category', { required: 'Category is required' })} className={`input ${errors.category ? 'input-error' : ''}`}>
            <option value="">Select category…</option>
            {categories.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          {errors.category && <p className="text-xs text-red-500 mt-0.5">{errors.category.message as string}</p>}
        </div>
        <div>
          <label className="label">Hours *</label>
          <input
            {...register('hours', hoursRules)}
            type="number" step="0.25"
            className={`input ${errors.hours ? 'input-error' : ''}`}
          />
          {errors.hours && <p className="text-xs text-red-500 mt-0.5">{errors.hours.message}</p>}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label">Project *</label>
          <select
            {...register('projectId', { required: 'Project is required' })}
            className={`input ${errors.projectId ? 'input-error' : ''}`}
            onChange={e => { register('projectId').onChange(e); handleProjectChange(e.target.value); }}
          >
            <option value="">Select project…</option>
            {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {errors.projectId && <p className="text-xs text-red-500 mt-0.5">{errors.projectId.message as string}</p>}
        </div>
        <div>
          <label className="label">Task *</label>
          <select
            {...register('taskId', { required: 'Task is required' })}
            className={`input ${errors.taskId ? 'input-error' : ''}`}
            disabled={!selectedProject?.tasks?.length}
            onChange={e => { register('taskId').onChange(e); handleTaskChange(e.target.value); }}
          >
            <option value="">Select task…</option>
            {(selectedProject?.tasks || []).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          {errors.taskId && <p className="text-xs text-red-500 mt-0.5">{errors.taskId.message as string}</p>}
        </div>
      </div>
      <div>
        <label className="label">Description *</label>
        <textarea {...register('description', descriptionRules)} className={`input ${errors.description ? 'input-error' : ''}`} rows={2} placeholder="What did you work on?" />
        {errors.description && <p className="text-xs text-red-500 mt-0.5">{errors.description.message}</p>}
      </div>
      <div className="flex items-center gap-4">
        <label className="flex items-center gap-2 cursor-pointer">
          <input {...register('isBillable')} type="checkbox" className="rounded" />
          <span className="text-sm">Billable</span>
        </label>
        <select {...register('entryType')} className="input w-auto">
          <option value="REGULAR">Regular</option>
          <option value="OVERTIME">Overtime</option>
          <option value="COMP_OFF">Comp Off</option>
          <option value="ON_CALL">On Call</option>
        </select>
        <div className="flex-1" />
        <button type="button" onClick={onCancel} className="btn-secondary btn-sm">Cancel</button>
        <button type="submit" disabled={isLoading} className="btn-primary btn-sm">
          {isLoading ? 'Saving...' : 'Add Entry'}
        </button>
      </div>
    </form>
  );
}
