"use client";

import { Loader2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef, useState, type ChangeEvent } from "react";
import { toast } from "sonner";

import { UserAvatar, bumpAvatarVersion } from "@/components/ui/UserAvatar";
import { Alert } from "@/components/ui/shadcn/alert";
import { Button } from "@/components/ui/shadcn/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/shadcn/dialog";
import {
  AVATAR_EXTENSION_CONTENT_TYPES,
  AVATAR_PRESETS,
  MAX_AVATAR_BYTES,
  avatarExtensionOf,
  presetImageUrl,
} from "@open-doing/core/features/users/avatar";
import { cn } from "@/lib/utils";

import { updateAvatarAction } from "../actions";

export interface AvatarSettingProps {
  userId: string;
  name: string;
  image: string | null;
}

/**
 * 个人设置头像区：当前头像预览 + 「更换头像」弹窗（上传图片 / 12 个预置）
 * + 「恢复默认头像」。预置与重置走 Server Action，上传走 `POST /api/avatars`；
 * 成功后 toast + `router.refresh()`，预览用渲染期同步的 props → state 即时更新。
 */
export function AvatarSetting({ userId, name, image }: AvatarSettingProps) {
  const t = useTranslations("users.avatar");
  const router = useRouter();

  const [current, setCurrent] = useState(image);
  const [synced, setSynced] = useState(image);
  if (image !== synced) {
    setSynced(image);
    setCurrent(image);
  }

  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  function handleOpenChange(next: boolean) {
    if (pending) return;
    if (next) setError(null);
    setOpen(next);
  }

  async function applyPreset(presetId: string | null) {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const result = await updateAvatarAction({ presetId });
      if (!result.ok) {
        setError(result.errors.form ?? t("saveFailed"));
        return;
      }
      setCurrent(result.data.image);
      bumpAvatarVersion();
      toast.success(t("saved"));
      setOpen(false);
      router.refresh();
    } catch {
      setError(t("saveFailed"));
    } finally {
      setPending(false);
    }
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    const file = input.files?.[0] ?? null;
    input.value = "";
    if (!file) return;

    if (file.size === 0) {
      setError(t("required"));
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      setError(t("tooLarge"));
      return;
    }
    if (!AVATAR_EXTENSION_CONTENT_TYPES[avatarExtensionOf(file.name)]) {
      setError(t("typeNotAllowed"));
      return;
    }

    setPending(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("file", file);
      const response = await fetch("/api/avatars", { method: "POST", body: form });
      const body = (await response.json().catch(() => null)) as
        | { ok: true; data: { image: string } }
        | { ok: false; errors?: { form?: string } }
        | null;
      if (!body?.ok) {
        setError(body?.errors?.form ?? t("uploadFailed"));
        return;
      }
      setCurrent(body.data.image);
      bumpAvatarVersion();
      toast.success(t("saved"));
      setOpen(false);
      router.refresh();
    } catch {
      setError(t("uploadFailed"));
    } finally {
      setPending(false);
    }
  }

  return (
    <div
      className="mb-4 flex items-center gap-4 border-b border-[var(--border-default)] pb-4"
      data-testid="settings-avatar-row"
    >
      <span className="shrink-0" data-testid="settings-avatar-preview">
        {current ? (
          <img
            data-testid="settings-avatar-preview-img"
            src={current}
            alt={name}
            className="size-16 rounded-full object-cover"
          />
        ) : (
          <UserAvatar userId={userId} name={name} size={64} />
        )}
      </span>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          data-testid="settings-avatar-change"
          disabled={pending}
          onClick={() => {
            setError(null);
            setOpen(true);
          }}
        >
          {t("change")}
        </Button>
        {current !== null ? (
          <Button
            type="button"
            variant="ghost"
            data-testid="settings-avatar-reset"
            disabled={pending}
            onClick={() => void applyPreset(null)}
          >
            {t("reset")}
          </Button>
        ) : null}
      </div>

      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("dialogTitle")}</DialogTitle>
          </DialogHeader>

          <div className="flex flex-col gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              className="hidden"
              data-testid="settings-avatar-file-input"
              onChange={(event) => void handleFileChange(event)}
            />
            <Button
              type="button"
              variant="outline"
              className="w-fit"
              data-testid="settings-avatar-upload"
              disabled={pending}
              onClick={() => fileInputRef.current?.click()}
            >
              {pending ? (
                <Loader2Icon className="animate-spin" aria-hidden="true" />
              ) : null}
              {t("uploadAction")}
            </Button>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-[13px] font-medium text-[var(--ink-700)]">
              {t("presetsLabel")}
            </span>
            <div className="grid grid-cols-6 gap-2">
              {AVATAR_PRESETS.map((id) => {
                const url = presetImageUrl(id);
                const selected = current === url;
                return (
                  <button
                    key={id}
                    type="button"
                    data-testid={`settings-avatar-preset-${id}`}
                    aria-label={id}
                    aria-pressed={selected}
                    disabled={pending}
                    onClick={() => void applyPreset(id)}
                    className={cn(
                      "rounded-full p-0.5 transition-shadow focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:opacity-60",
                      selected
                        ? "ring-2 ring-[var(--purple-600)] ring-offset-2 ring-offset-[var(--card)]"
                        : "",
                    )}
                  >
                    <img
                      src={url}
                      alt=""
                      className="size-11 rounded-full"
                      draggable={false}
                    />
                  </button>
                );
              })}
            </div>
          </div>

          {error ? (
            <Alert variant="destructive" role="alert" data-testid="settings-avatar-error">
              {error}
            </Alert>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
