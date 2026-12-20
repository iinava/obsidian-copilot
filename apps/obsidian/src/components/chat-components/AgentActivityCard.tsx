import { cn } from "@/lib/utils";
import { ChevronRight, type LucideIcon } from "lucide-react";
import React, { useId } from "react";

export interface AgentActivityCardProps {
  icon?: LucideIcon | React.ReactElement;
  label: React.ReactNode;
  trailing?: React.ReactNode;
  secondary?: React.ReactNode;
  expandable?: boolean;
  open?: boolean;
  active?: boolean;
  onToggle?: () => void;
  onOpen?: () => void;
  children?: React.ReactNode;
}

export const AgentActivityCard: React.FC<AgentActivityCardProps> = ({
  icon: Icon,
  label,
  trailing,
  secondary,
  expandable = false,
  open = false,
  active = false,
  onToggle,
  onOpen,
  children,
}) => {
  const bodyId = useId();
  const canToggle = expandable && onToggle !== undefined;
  const activate = canToggle ? onToggle : onOpen;

  return (
    <div
      className={cn(
        "copilot-affect-trace-card tw-my-1 tw-flex tw-w-full tw-flex-col tw-gap-0.5",
        active && "is-active"
      )}
    >
      <div
        data-agent-activity-card-header
        className={cn(
          "copilot-affect-trace-header tw-flex tw-w-full tw-items-center tw-gap-1.5 tw-text-left tw-text-sm tw-text-faint",
          activate
            ? "tw-cursor-pointer hover:tw-text-normal focus-visible:tw-text-normal"
            : "tw-cursor-default"
        )}
        role={activate ? "button" : undefined}
        tabIndex={activate ? 0 : undefined}
        aria-expanded={canToggle ? open : undefined}
        aria-controls={canToggle ? bodyId : undefined}
        onClick={activate}
        onKeyDown={
          activate
            ? (event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                activate();
              }
            : undefined
        }
      >
        {Icon ? (
          <span className="tw-flex tw-h-3.5 tw-min-w-3.5 tw-shrink-0 tw-items-center tw-justify-center">
            {"props" in Icon ? Icon : <Icon className="tw-size-3.5 tw-text-normal" />}
          </span>
        ) : null}
        <div className="tw-flex tw-min-w-0 tw-flex-1 tw-items-center tw-gap-1 tw-truncate tw-font-medium">
          {label}
        </div>
        {trailing}
        {canToggle ? (
          <ChevronRight
            className={cn("tw-size-3 tw-shrink-0 tw-transition-transform", open && "tw-rotate-90")}
          />
        ) : null}
      </div>
      {secondary ? (
        <div className="tw-truncate tw-pl-6 tw-text-xs tw-text-muted">{secondary}</div>
      ) : null}
      {canToggle && open ? (
        <div
          id={bodyId}
          className="copilot-affect-trace-body tw-ml-2 tw-mt-0.5 tw-flex tw-flex-col tw-gap-1 tw-border-l tw-border-border tw-pb-1.5 tw-pl-3 tw-pr-2"
        >
          {children}
        </div>
      ) : null}
    </div>
  );
};
