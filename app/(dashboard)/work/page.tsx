'use client';

import { useEffect, useMemo, useState } from 'react';
import { createBrowserClient } from '@supabase/ssr';
import type { ApiResponse } from '@/types/api';
import type { Task } from '@/types/tasks';
import { TaskControls } from '@/components/work/TaskControls';
import { TaskKanbanView } from '@/components/work/TaskKanbanView';
import { TaskListView } from '@/components/work/TaskListView';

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

const TASKS_PER_PAGE = 100;

export default function WorkPage() {
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [groupBy, setGroupBy] = useState<GroupBy>('project');
  const [orderBy, setOrderBy] = useState<OrderBy>('due_date');
  const [tasks, setTasks] = useState<WorkTask[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [isBoard, setIsBoard] = useState(false);
  const [ledProjectIds, setLedProjectIds] = useState<ReadonlySet<string>>(new Set());

  const supabase = useMemo(
    () =>
      createBrowserClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
      ),
    [],
  );

  useEffect(() => {
    async function fetchOwnTasks(userId: string, accessToken: string) {
      const ownTasks: WorkTask[] = [];

      for (let page = 1; ; page += 1) {
        const response = await fetch(
          `/api/tasks?assigned_to=${userId}&per_page=${TASKS_PER_PAGE}&page=${page}`,
          { headers: { Authorization: `Bearer ${accessToken}` } },
        );
        const body = (await response.json()) as ApiResponse<TasksResponse>;
        if (!response.ok || body.error) throw new Error('Could not load tasks');

        ownTasks.push(...body.data.tasks);
        if (body.data.tasks.length < TASKS_PER_PAGE) return ownTasks;
      }
    }

    async function loadTasks() {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!session) throw new Error('Not signed in');

        const userId: string = session.user.id;
        const [ownTasks, roleResult, ledProjectsResult] = await Promise.all([
          fetchOwnTasks(userId, session.access_token),
          supabase.from('users').select('org_role_id').eq('user_id', userId).maybeSingle(),
          supabase.from('projects').select('project_id').eq('created_by', userId),
        ]);

        // Only decides which drags the board offers; the API makes the real check. An
        // unknown role counts as Member.
        const orgRoleId: number = roleResult.data?.org_role_id ?? 1;
        const ledProjects: { project_id: string }[] =
          orgRoleId === 2 ? (ledProjectsResult.data ?? []) : [];

        setTasks(ownTasks);
        setCurrentUserId(userId);
        setIsBoard(orgRoleId === 3);
        setLedProjectIds(new Set(ledProjects.map((project) => project.project_id)));
      } catch {
        setLoadError('Could not load your tasks. Please refresh the page.');
      } finally {
        setIsLoading(false);
      }
    }

    void loadTasks();
  }, [supabase]);

  function handleTaskChange(taskId: string, changes: Partial<Task>) {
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
        />
      </div>

      {isLoading ? (
        <p className="text-warm-gray">Loading...</p>
      ) : loadError ? (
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
    </div>
  );
}
