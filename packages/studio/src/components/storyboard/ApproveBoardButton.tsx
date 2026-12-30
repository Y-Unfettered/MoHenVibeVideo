import { useStudioShellContext } from "../../contexts/StudioContext";
import { copyTextToClipboard } from "../../utils/clipboard";
import { trackStudioEvent } from "../../utils/studioTelemetry";
import { Button } from "../ui";

export const APPROVE_WORDS = "分镜已批准。根据它构建视频。";

/** Studio talks to the person's own agent through their chat: Approve copies the go for them to paste there. */
export function ApproveBoardButton() {
  const { showToast } = useStudioShellContext();
  const approve = async () => {
    const copied = await copyTextToClipboard(APPROVE_WORDS);
    trackStudioEvent("storyboard_action", {
      action: copied ? "approve_copied" : "approve_copy_failed",
    });
    showToast(
      copied
        ? "已复制。粘贴给你的智能体以开始构建。"
        : `无法复制。请告诉你的智能体：「${APPROVE_WORDS}」`,
      "info",
    );
  };
  return (
    <Button
      variant="primary"
      size="sm"
      onClick={() => void approve()}
      data-testid="storyboard-approve"
    >
      批准
    </Button>
  );
}
