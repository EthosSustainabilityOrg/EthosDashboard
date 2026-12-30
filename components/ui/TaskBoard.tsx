'use client';

import { useId, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type {
  Announcements,
  CollisionDetection,
  DragEndEvent,
  KeyboardCoordinateGetter,
} from '@dnd-kit/core';
import { createBrowserClient } from '@supabase/ssr';
import type { ApiResponse } from '@/types/api';
import type { Task, TaskStatus } from '@/types/tasks';
import { Badge } from '@/components/ui/Badge';
import { TASK_STATUS_COLUMNS, canMoveTask, canMoveTaskTo } from '@/lib/task-permissions';

type TaskBoardProps<T extends Task> = {
  tasks: T[];
  currentUserId: string | null;
  /** True for Board, or the Lead who created the task's project. */
  canManageTask: (task: T) => boolean;
  /** Must merge into the latest state: called to move a card, and again if the save fails. */
  onTaskChange: (taskId: string, changes: Partial<Task>) => void;
  renderCard: (task: T) => ReactNode;
  onTaskClick?: (task: T) => void;
};

const SAVE_ERROR = 'Could not update the task status. Please try again.';

// Space picks up and drops. Enter is left alone so it still opens a clickable card.
const keyboardCodes = { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] };

// A pointer must be inside a column, so letting go outside the board cancels. Keyboard
// drags have no pointer and use the card's own position.
const detectColumn: CollisionDetection = (args) =>
  args.pointerCoordinates ? pointerWithin(args) : rectIntersection(args);

/** Arrow keys jump a whole column, skipping any the card may not enter. */
const nextColumnCoordinates: KeyboardCoordinateGetter = (event, { context }) => {
  const step =
    event.code === 'ArrowRight' || event.code === 'ArrowDown'
      ? 1
      : event.code === 'ArrowLeft' || event.code === 'ArrowUp'
        ? -1
        : 0;
  if (step === 0) return undefined;
  event.preventDefault();

  const open = TASK_STATUS_COLUMNS.filter(
    (status) => context.droppableContainers.get(status)?.disabled === false,
  );
  const current = open.findIndex((status) => status === context.over?.id);
  const next = open[current + step];
  const rect = next ? context.droppableRects.get(next) : undefined;

  return rect ? { x: rect.left + 16, y: rect.top + 56 } : undefined;
};

function TaskCard({
  id,
  movable,
  onClick,
  children,
}: {
  id: string;
  movable: boolean;
  onClick?: () => void;
  children: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id, disabled: !movable });
  const className = `block w-full rounded-lg border border-sand bg-cream p-3 text-left ${
    movable ? 'cursor-grab touch-manipulation select-none' : ''
  } ${onClick ? 'transition hover:shadow-md' : ''} ${isDragging ? 'opacity-40' : ''}`;
  const dragProps = movable ? { ...attributes, ...listeners } : {};

  return onClick ? (
    <button ref={setNodeRef} type="button" onClick={onClick} className={className} {...dragProps}>
      {children}
    </button>
  ) : (
    <article ref={setNodeRef} className={className} {...dragProps}>
      {children}
    </article>
  );
}

function BoardColumn({
  status,
  count,
  disabled,
  children,
}: {
  status: TaskStatus;
  count: number;
  disabled: boolean;
  children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status, disabled });

  return (
    <section
      ref={setNodeRef}
      className={`min-h-96 min-w-0 rounded-xl border p-4 transition ${
        status === 'Awaiting Input' ? 'bg-peach-light' : 'bg-cream'
      } ${isOver ? 'border-espresso' : 'border-sand'} ${disabled ? 'opacity-50' : ''}`}
    >
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-sm font-bold text-espresso">{status}</h2>
        <Badge label={String(count)} variant="neutral" />
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

/** Kanban columns with drag-and-drop status changes, saved through PATCH /api/tasks/:id. */
export function TaskBoard<T extends Task>({
  tasks,
  currentUserId,
  canManageTask,
  onTaskChange,
  renderCard,
  onTaskClick,
}: TaskBoardProps<T>) {
  const dndId = useId();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [savingIds, setSavingIds] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState('');

  const supabase = useMemo(
    () =>
      createBrowserClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
      ),
    [],
  );

  const sensors = useSensors(
    // A small distance keeps an ordinary click opening the card.
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // Press and hold on touch, so swiping over a card still scrolls the page.
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { keyboardCodes, coordinateGetter: nextColumnCoordinates }),
  );

  const actorFor = (task: T) => ({ userId: currentUserId, canManage: canManageTask(task) });
  const findTask = (id: string | number) => tasks.find((task) => task.task_id === id);
  const titleOf = (id: string | number) => findTask(id)?.title ?? 'task';
  const activeTask = activeId ? findTask(activeId) : undefined;

  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${titleOf(active.id)}.`,
    onDragOver: ({ active, over }) =>
      over ? `${titleOf(active.id)} is over ${over.id}.` : undefined,
    onDragEnd: ({ active, over }) =>
      over
        ? `${titleOf(active.id)} was dropped in ${over.id}.`
        : `${titleOf(active.id)} was not moved.`,
    onDragCancel: ({ active }) => `Move cancelled. ${titleOf(active.id)} was not moved.`,
  };

  async function saveStatus(task: T, status: TaskStatus) {
    setError('');
    setSavingIds((current) => new Set(current).add(task.task_id));
    onTaskChange(task.task_id, { status });

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      const response = await fetch(`/api/tasks/${task.task_id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({ status }),
      });
      const body = (await response.json()) as ApiResponse<Task>;

      if (!response.ok || body.error) {
        onTaskChange(task.task_id, { status: task.status });
        setError(body.error?.message ?? SAVE_ERROR);
      } else {
        onTaskChange(task.task_id, body.data);
      }
    } catch {
      onTaskChange(task.task_id, { status: task.status });
      setError(SAVE_ERROR);
    } finally {
      setSavingIds((current) => {
        const next = new Set(current);
        next.delete(task.task_id);
        return next;
      });
    }
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    setActiveId(null);
    const task = findTask(active.id);
    const status = TASK_STATUS_COLUMNS.find((column) => column === over?.id);
    if (!task || !status || status === task.status) return;
    if (!canMoveTaskTo(task, status, actorFor(task))) return;
    void saveStatus(task, status);
  }

  return (
    <DndContext
      id={dndId}
      sensors={sensors}
      collisionDetection={detectColumn}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable:
            'Press Space to pick up this task, use the arrow keys to choose a column, and press Space again to drop it. Press Escape to cancel.',
        },
      }}
      onDragStart={({ active }) => setActiveId(String(active.id))}
      onDragCancel={() => setActiveId(null)}
      onDragEnd={handleDragEnd}
    >
      {error ? (
        <p role="alert" className="mb-4 text-sm text-red-500">
          {error}
        </p>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-4">
        {TASK_STATUS_COLUMNS.map((status) => {
          const columnTasks = tasks.filter((task) => task.status === status);

          return (
            <BoardColumn
              key={status}
              status={status}
              count={columnTasks.length}
              disabled={
                activeTask !== undefined &&
                !canMoveTaskTo(activeTask, status, actorFor(activeTask))
              }
            >
              {columnTasks.map((task) => (
                <TaskCard
                  key={task.task_id}
                  id={task.task_id}
                  movable={!savingIds.has(task.task_id) && canMoveTask(task, actorFor(task))}
                  onClick={onTaskClick ? () => onTaskClick(task) : undefined}
                >
                  {renderCard(task)}
                </TaskCard>
              ))}
            </BoardColumn>
          );
        })}
      </div>

      <DragOverlay dropAnimation={null}>
        {activeTask ? (
          <div className="cursor-grabbing rounded-lg border border-sand bg-cream p-3 text-left shadow-lg">
            {renderCard(activeTask)}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
