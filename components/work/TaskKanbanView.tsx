'use client';

import type { Task } from '@/types/tasks';
import { Tag } from '@/components/ui/Tag';
import { TaskBoard } from '@/components/ui/TaskBoard';
import { formatDate as formatOrgDate } from '@/lib/format-date';
import { canMoveTask } from '@/lib/task-permissions';

type WorkTask = Task & {
  project_name: string;
  assignee_name: string;
};

type TaskKanbanViewProps = {
  tasks: WorkTask[];
  currentUserId: string | null;
  /** Board, or the Lead who created the task's project. */
  canManageTask: (task: WorkTask) => boolean;
  onTaskChange: (taskId: string, changes: Partial<Task>) => void;
};

function formatDate(value: string | null) {
  if (!value) return 'No due date';
  return formatOrgDate(new Date(value), {
    month: 'short',
    day: 'numeric',
  });
}

export function TaskKanbanView({
  tasks,
  currentUserId,
  canManageTask,
  onTaskChange,
}: TaskKanbanViewProps) {
  return (
    <TaskBoard
      tasks={tasks}
      currentUserId={currentUserId}
      canManageTask={canManageTask}
      onTaskChange={onTaskChange}
      renderCard={(task) => (
        <>
          <h3 className="text-sm font-semibold text-espresso">{task.title}</h3>
          <div className="mt-3 flex items-center justify-between gap-3">
            <Tag label={task.project_name} color="sand" />
            <span className="text-xs text-warm-gray">{formatDate(task.due_date)}</span>
          </div>
          {task.status === 'Awaiting Input' &&
          !canMoveTask(task, { userId: currentUserId, canManage: canManageTask(task) }) ? (
            <p className="mt-3 text-xs text-brown-mid">
              This task needs input from your Project Lead before you can continue.
            </p>
          ) : null}
        </>
      )}
    />
  );
}
