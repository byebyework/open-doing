"use client";

import type { User } from "@open-doing/types";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { logoutAction } from "@/features/auth/actions";
import { NotificationBell } from "@/features/notifications/components/NotificationBell";

import { UserMenu } from "./UserMenu";

export function SidebarFooter({ user }: { user: User | null }) {
  const router = useRouter();
  const t = useTranslations("nav");
  const [loggingOut, setLoggingOut] = useState(false);

  async function handleLogout() {
    if (loggingOut) return;

    setLoggingOut(true);
    try {
      const result = await logoutAction();
      if (result.ok) {
        router.push("/login");
        router.refresh();
      }
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <div className="mt-2 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3 group-data-[collapsed]/sidebar:flex-col group-data-[collapsed]/sidebar:justify-center group-data-[collapsed]/sidebar:gap-2.5">
      {user ? (
        <UserMenu
          user={user}
          loggingOut={loggingOut}
          onLogout={() => void handleLogout()}
        />
      ) : (
        <span
          className="h-[30px] w-[30px] shrink-0 rounded-full bg-[var(--surface-inset)]"
          aria-label={t("notSignedInAria")}
          role="img"
        />
      )}
      <NotificationBell />
    </div>
  );
}
