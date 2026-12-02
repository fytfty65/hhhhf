"use client";

import type { ReactNode } from "react";
import { ChevronDown, GripVertical } from "lucide-react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { OverviewModule } from "../lib/tripOverview";
import styles from "./TripOverview.module.css";

interface Props {
  id: OverviewModule;
  title: string;
  icon: ReactNode;
  actions?: ReactNode;
  collapsed: boolean;
  onToggle: () => void;
  children: ReactNode;
}

export default function TripOverviewModule({
  id,
  title,
  icon,
  actions,
  collapsed,
  onToggle,
  children,
}: Props) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
    isOver,
  } = useSortable({
    id,
    transition: { duration: 260, easing: "cubic-bezier(.22,1,.36,1)" },
  });
  return (
    <section
      ref={setNodeRef}
      className={styles.module}
      data-module={id}
      data-dragging={isDragging}
      data-over={isOver}
      data-collapsed={collapsed}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      aria-label={title}
    >
      <header className={styles.moduleHeader}>
        <h3>
          {icon}
          {title}
        </h3>
        <div className={styles.moduleActions}>
          {actions}
          <button
            ref={setActivatorNodeRef}
            className={styles.grip}
            {...attributes}
            {...listeners}
            aria-label={"拖动" + title + "调整顺序"}
            title="拖动调整顺序"
          >
            <GripVertical />
          </button>
          <button
            className={styles.fold}
            onClick={onToggle}
            aria-expanded={!collapsed}
            aria-label={(collapsed ? "展开" : "折叠") + title}
            aria-controls={"overview-" + id}
          >
            <ChevronDown />
          </button>
        </div>
      </header>
      <div
        id={"overview-" + id}
        hidden={collapsed}
        className={styles.moduleBody}
      >
        {children}
      </div>
    </section>
  );
}
