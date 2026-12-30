"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";

import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { Button } from "@/components/ui/shadcn/button";

import { cancelJoinRequestAction } from "../actions";

/**
 * 取消加入申请按钮（客户端交互层）。
 *
 * 破坏性操作走 `ConfirmModal` 二次确认；失败时以 toast 提示 action 返回的
 * form 错误（如「加入申请不存在或已失效」），成功后刷新服务端数据。
 */
export function CancelJoinRequestButton({
  requestId,
  workspaceName,
}: {
  requestId: string;
  workspaceName: string;
}) {
  const router = useRouter();
  const t = useTranslations("teams");
  const tCommon = useTranslations("common");
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  async function handleConfirm() {
    setSubmitting(true);

    try {
      const result = await cancelJoinRequestAction({ requestId });

      if (!result.ok) {
        toast.error(result.errors.form ?? t("cancelRequestFailedUi"));
        return;
      }

      toast.success(t("cancelRequestDone"));
      setConfirming(false);
      router.refresh();
    } catch {
      toast.error(tCommon("networkError"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="text-destructive hover:text-destructive"
        onClick={() => setConfirming(true)}
      >
        {t("cancelRequest")}
      </Button>

      <ConfirmModal
        open={confirming}
        title={t("cancelRequest")}
        content={t("cancelRequestConfirm", { team: workspaceName })}
        confirmText={t("cancelRequest")}
        danger
        loading={submitting}
        onConfirm={handleConfirm}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}
