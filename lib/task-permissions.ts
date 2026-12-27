/**
 * lib/task-permissions.ts
 * Which status changes the kanban boards offer.
 *
 * These mirror PATCH /api/tasks/:task_id, which is what actually enforces them. They
 * exist so a board never offers a drag the server will refuse; they grant nothing.
 */
import type { Task, TaskStatus } from '@/types/tasks';

export const TASK_STATUS_COLUMNS: readonly TaskStatus[] = [
  'Not Started',
  'In Progress',
  'Awaiting Input',
  'Complete',
];

export type TaskActor = {
  userId: string | null;
  /** Board, or the Project Lead who created this task's project. */
  canManage: boolean;
};

/** Members move only their own tasks, and cannot unblock one that is Awaiting Input. */
export function canMoveTask(
  task: Pick<Task, 'assigned_to' | 'status'>,
  actor: TaskActor,
): boolean {
  if (actor.canManage) return true;
  if (!actor.userId || task.assigned_to !== actor.userId) return false;
  return task.status !== 'Awaiting Input';
}

/** Only a managing Lead or Board may put a task into Awaiting Input. */
export function canMoveTaskTo(
  task: Pick<Task, 'assigned_to' | 'status'>,
  status: TaskStatus,
  actor: TaskActor,
): boolean {
  if (!canMoveTask(task, actor)) return false;
  return actor.canManage || status !== 'Awaiting Input';
}
