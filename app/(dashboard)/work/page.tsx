'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ApiResponse } from '@/types/api';
import type { Task } from '@/types/tasks';
import { TaskControls } from '@/components/work/TaskControls';
import { TaskKanbanView } from '@/components/work/TaskKanbanView';
import { TaskListView } from '@/components/work/TaskListView';
import { useRefetchOnFocus } from '@/lib/use-refetch-on-focus';

type ViewMode = 'list' | 'kanban';
type GroupBy = 'project' | 'status' | 'due_date';
type OrderBy = 'due_date' | 'updated' | 'alpha';

type WorkTask = Task & {
  project_name: string;
  assignee_name: string;
};

type TasksResponse = {
  tasks: WorkTask[];
  total: number;
  page: number;
  per_page: number;
};

type MyWork = {
  userId: string;
  tasks: WorkTask[];
  isBoard: boolean;
  ledProjectIds: ReadonlySet<string>;
};

const TASKS_PER_PAGE = 100;

/** The user's own tasks on active projects, or with `closed` only those on closed ones. */
async function fetchOwnTasks(userId: string, accessToken: string, closed: boolean) {
  const ownTasks: WorkTask[] = [];

  for (let page = 1; ; page += 1) {
    const response = await fetch(
      `/api/tasks?assigned_to=${userId}&closed=${closed}&per_page=${TASKS_PER_PAGE}&page=${page}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    const body = (await response.json()) as ApiResponse<TasksResponse>;
    if (!response.ok || body.error) throw new Error('Could not load tasks');

    ownTasks.push(...body.data.tasks);
    if (body.data.tasks.length < TASKS_PER_PAGE) return ownTasks;
  }
}

async function fetchMyWork(supabase: SupabaseClient): Promise<MyWork> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error('Not signed in');

  const userId = session.user.id;
  const [tasks, roleResult, ledProjectsResult] = await Promise.all([
    fetchOwnTasks(userId, session.access_token, false),
    supabase.from('users').select('org_role_id').eq('user_id', userId).maybeSingle(),
    supabase.from('projects').select('project_id').eq('created_by', userId),
  ]);

  // The role only decides which drags the board offers; the API makes the real check. An
  // unknown role counts as Member.
  const orgRoleId: number = roleResult.data?.org_role_id ?? 1;
  const ledProjects: { project_id: string }[] =
    orgRoleId === 2 ? (ledProjectsResult.data ?? []) : [];

  return {
    userId,
    tasks,
    isBoard: orgRoleId === 3,
    ledProjectIds: new Set(ledProjects.map((project) => project.project_id)),
  };
}

export default function WorkPage() {
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [groupBy, setGroupBy] = useState<GroupBy>('project');
  const [orderBy, setOrderBy] = useState<OrderBy>('due_date');
  const [tasks, setTasks] = useState<WorkTask[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const [closedTasks, setClosedTasks] = useState<WorkTask[] | null>(null);
  const [closedError, setClosedError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [isBoard, setIsBoard] = useState(false);
  const [ledProjectIds, setLedProjectIds] = useState<ReadonlySet<string>>(new Set());
  const taskChanges = useRef(0);

  const supabase = useMemo(
    () =>
      createBrowserClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
      ),
    [],
  );

  function showMyWork(work: MyWork) {
    setTasks(work.tasks);
    setCurrentUserId(work.userId);
    setIsBoard(work.isBoard);
    setLedProjectIds(work.ledProjectIds);
    setHasLoaded(true);
  }

  async function loadClosedTasks() {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) throw new Error('Not signed in');

      setClosedTasks(await fetchOwnTasks(session.user.id, session.access_token, true));
      setClosedError('');
    } catch {
      setClosedError('Could not load tasks from closed projects. Please try again.');
    }
  }

  useEffect(() => {
    fetchMyWork(supabase)
      .then(showMyWork)
      .catch(() => setLoadError('Could not load your tasks. Please refresh the page.'))
      .finally(() => setIsLoading(false));
  }, [supabase]);

  async function refetchTasks() {
    const changesBefore = taskChanges.current;

    try {
      const work = await fetchMyWork(supabase);
      // A card moved while this was loading makes the response stale, so keep the move.
      if (taskChanges.current === changesBefore) showMyWork(work);
    } catch {
      // Keep what is on screen; the next return to the tab tries again.
    }
  }

  useRefetchOnFocus(async () => {
    await Promise.all([refetchTasks(), showClosed ? loadClosedTasks() : undefined]);
  });

  function handleShowClosedChange(next: boolean) {
    setShowClosed(next);
    if (next) void loadClosedTasks();
  }

  function handleTaskChange(taskId: string, changes: Partial<Task>) {
    taskChanges.current += 1;
    setTasks((current) =>
      current.map((task) => (task.task_id === taskId ? { ...task, ...changes } : task)),
    );
  }

  const incompleteCount = tasks.filter((task) => task.status !== 'Complete').length;

  return (
    <div className="mx-auto w-full max-w-6xl px-8 py-10">
      <header className="mb-8 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-3xl font-bold text-espresso">My Work</h1>
          <p className="mt-2 text-sm text-warm-gray">
            {incompleteCount} tasks remaining
          </p>
        </div>
      </header>

      <div className="mb-8">
        <TaskControls
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          groupBy={groupBy}
          onGroupByChange={setGroupBy}
          orderBy={orderBy}
          onOrderByChange={setOrderBy}
          showClosed={showClosed}
          onShowClosedChange={handleShowClosedChange}
        />
      </div>

      {isLoading ? (
        <p className="text-warm-gray">Loading...</p>
      ) : !hasLoaded ? (
        <p role="alert" className="text-sm text-red-500">{loadError}</p>
      ) : viewMode === 'list' ? (
        <TaskListView tasks={tasks} groupBy={groupBy} orderBy={orderBy} />
      ) : (
        <TaskKanbanView
          tasks={tasks}
          currentUserId={currentUserId}
          canManageTask={(task) => isBoard || ledProjectIds.has(task.project_id)}
          onTaskChange={handleTaskChange}
        />
      )}

      {showClosed ? (
        <section className="mt-10 border-t border-sand pt-8">
          <h2 className="mb-1 text-xl font-bold text-espresso">Closed projects</h2>
          <p className="mb-6 text-sm text-warm-gray">Kept as a record. These tasks can&apos;t be moved.</p>
          {closedTasks === null ? (
            closedError ? (
              <p role="alert" className="text-sm text-red-500">{closedError}</p>
            ) : (
              <p className="text-warm-gray">Loading...</p>
            )
          ) : closedTasks.length === 0 ? (
            <p className="text-sm text-warm-gray">No tasks from closed projects</p>
          ) : (
            <TaskListView tasks={closedTasks} groupBy={groupBy} orderBy={orderBy} />
          )}
        </section>
      ) : null}
    </div>
  );
}
