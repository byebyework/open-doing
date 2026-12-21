"use client";

import { displayName, type User } from "@open-doing/types";
import { CheckIcon, ChevronRightIcon, CopyIcon } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";

import { UserAvatar } from "@/components/ui/UserAvatar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/shadcn/popover";
import { personalSettingsHref } from "@open-doing/core/lib/routes";

export interface UserMenuProps {
  user: User;
  loggingOut: boolean;
  onLogout: () => void;
}

interface UserAccountCardProps extends UserMenuProps {
  onNavigate?: () => void;
}

export function UserAccountCard({
  user,
  loggingOut,
  onLogout,
  onNavigate,
}: UserAccountCardProps) {
  const tProfile = useTranslations("users.profile");
  const tNav = useTranslations("nav");
  const [copied, setCopied] = useState(false);
  const name = displayName(user);
  const showUsername = user.username !== name;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(user.uid);
      setCopied(true);
      toast.success(tProfile("uidCopied"));
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(tProfile("uidCopyFailed"));
    }
  }

  return (
    <div>
      <div className="flex items-center gap-3">
        <span className="shrink-0 rounded-full ring-2 ring-[var(--primary)] ring-offset-2 ring-offset-[var(--surface-white)]">
          <UserAvatar userId={user.id} name={displayName(user)} size={48} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-semibold text-[var(--ink-900)]">
            {name}
          </div>
          {showUsername ? (
            <div className="mt-0.5 truncate text-[12px] text-[color:var(--color-text-muted)]">
              {tProfile("usernameLabel")} {user.username}
            </div>
          ) : null}
        </div>
      </div>

      <div
        data-testid="user-menu-uid"
        className="mt-3 rounded-[var(--radius-8)] bg-[var(--surface-subtle)] p-3"
      >
        <div className="text-[12px] font-medium text-[color:var(--color-text-muted)]">
          {tProfile("uidLabel")}
        </div>
        <div className="mt-1 flex items-center justify-between gap-2">
          <span
            data-testid="user-menu-uid-value"
            className="min-w-0 truncate font-mono text-[13px] text-[var(--ink-900)]"
          >
            {user.uid}
          </span>
          <button
            type="button"
            aria-label={tProfile("uidCopy")}
            data-testid="user-menu-uid-copy"
            className="inline-flex size-8 flex-none items-center justify-center rounded-[var(--radius-8)] text-[var(--ink-500)] transition-colors hover:bg-[var(--surface-white)] hover:text-[var(--ink-900)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
            onClick={() => void handleCopy()}
          >
            {copied ? (
              <CheckIcon
                className="size-4 text-[var(--success-500)]"
                aria-hidden="true"
              />
            ) : (
              <CopyIcon className="size-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      <div className="mt-2 flex flex-col">
        <Link
          href={personalSettingsHref()}
          data-testid="user-menu-settings"
          onClick={onNavigate}
          className="flex min-h-[34px] items-center justify-between rounded-[var(--radius-8)] px-2.5 py-1.5 text-[13px] font-medium text-[var(--ink-900)] transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
        >
          {tNav("personalSettings")}
          <ChevronRightIcon
            className="size-4 text-[var(--ink-500)]"
            aria-hidden="true"
          />
        </Link>
        <button
          type="button"
          data-testid="user-menu-logout"
          disabled={loggingOut}
          onClick={onLogout}
          className="flex min-h-[34px] items-center rounded-[var(--radius-8)] px-2.5 py-1.5 text-left text-[13px] font-medium text-[var(--error)] transition-colors hover:bg-[var(--error-bg)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:opacity-60"
        >
          {tNav("logout")}
        </button>
      </div>
    </div>
  );
}

export function UserMenu({ user, loggingOut, onLogout }: UserMenuProps) {
  const tNav = useTranslations("nav");
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="user-menu-button"
          aria-label={tNav("currentUserAria", { name: displayName(user) })}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent px-1.5 py-1 text-left transition-colors hover:bg-[var(--surface-inset)] group-data-[collapsed]/sidebar:flex-none group-data-[collapsed]/sidebar:justify-center group-data-[collapsed]/sidebar:gap-0 group-data-[collapsed]/sidebar:p-0"
        >
          <UserAvatar userId={user.id} name={displayName(user)} size={30} />
          <span className="min-w-0 flex-1 group-data-[collapsed]/sidebar:hidden">
            <span className="block truncate text-[13px] font-semibold text-[var(--ink-900)]">
              {displayName(user)}
            </span>
            <span className="block truncate text-[11px] text-[var(--color-text-muted)]">
              @{user.username}
            </span>
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        className="w-[264px] p-3"
      >
        <UserAccountCard
          user={user}
          loggingOut={loggingOut}
          onLogout={onLogout}
          onNavigate={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  );
}
