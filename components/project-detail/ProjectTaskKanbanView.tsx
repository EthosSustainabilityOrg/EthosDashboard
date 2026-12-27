'use client';

import type { Task } from '@/types/tasks';
import { TaskBoard } from '@/components/ui/TaskBoard';
import { formatDate as formatOrgDate } from '@/lib/format-date';

type ProjectTask = Task & {
  project_name?: string;
  assignee_name: string;
  created_by_name?: string;
};

type ProjectTaskKanbanViewProps = {
  tasks: ProjectTask[];
  currentUserId: string;
  /** Board, or the Lead who created this project. */
  canManage: boolean;
  readOnly: boolean;
  onTaskClick: (task: ProjectTask) => void;
  onTaskChange: (taskId: string, changes: Partial<Task>) => void;
};

function initials(name: string) {
  return name
    .split(' ')
    .map((part) => part.charAt(0))
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

function formatDate(value: string | null) {
  if (!value) return 'No due date';
  return formatOrgDate(new Date(value), {
    month: 'short',
    day: 'numeric',
  });
}

export function ProjectTaskKanbanView({
  tasks,
  currentUserId,
  canManage,
  readOnly,
  onTaskClick,
  onTaskChange,
}: ProjectTaskKanbanViewProps) {
  return (
    <TaskBoard
      tasks={tasks}
      currentUserId={readOnly ? null : currentUserId}
      canManageTask={() => canManage && !readOnly}
      onTaskChange={onTaskChange}
      onTaskClick={onTaskClick}
      renderCard={(task) => (
        <>
          <h3 className="text-sm font-semibold text-espresso">{task.title}</h3>
          <div className="mt-3 flex items-center justify-between gap-3">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-peach text-xs font-bold text-espresso">
              {initials(task.assignee_name)}
            </span>
            <span className="text-xs text-warm-gray">{formatDate(task.due_date)}</span>
          </div>
        </>
      )}
    />
  );
}
