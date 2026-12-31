import { useEffect, useState } from "react";
import { ShieldWarning } from "@phosphor-icons/react";
import {
  agentProviderLabels,
  approvableApproval,
  type AgentApprovalDecision,
  type AgentApprovalRequest,
} from "./mohenAgentClient";
import "./mohen-agent-approval.css";

const riskLabels: Record<AgentApprovalRequest["risk"], string> = {
  low: "低风险",
  medium: "中风险",
  high: "高风险",
};
const deniedLabels: Record<string, string> = {
  unknown_tool: "未知工具",
  unknown_path: "路径无法确认",
  multiple_paths: "涉及多个路径",
  outside_project: "项目外路径",
  internal_path: "内部目录",
  shell_or_network: "命令或网络操作",
  delete: "删除操作",
};

/**
 * One pending per-item tool approval for the running run. The decision is
 * single-use (allow_once / reject / cancelled); there is no allow-always.
 * High-risk, outside-project, shell/network, unknown or multi-path
 * requests are hard-denied by the server, so "允许一次" stays disabled for
 * them here too. Leaving a request unanswered lets it expire, which the
 * backend treats as rejection — nothing executes without a decision.
 */
export function MohenAgentApprovalCard({
  approval,
  deciding,
  onDecide,
}: {
  approval: AgentApprovalRequest;
  deciding: boolean;
  onDecide: (approvalId: string, decision: AgentApprovalDecision) => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const remaining = Math.max(0, Math.ceil((Date.parse(approval.expiresAt) - now) / 1000));
  const expired = remaining <= 0;
  const approvable = approvableApproval(approval, now);
  return (
    <section
      className="mh-agent-approval"
      role="alertdialog"
      aria-label={`${agentProviderLabels[approval.provider]} 工具审批`}
      data-risk={approval.risk}
    >
      <header>
        <ShieldWarning size={16} />
        <b>
          {agentProviderLabels[approval.provider]} 请求批准 · {approval.tool.title}
        </b>
        <span className="mh-agent-approval-risk">{riskLabels[approval.risk]}</span>
      </header>
      <dl>
        <div>
          <dt>操作</dt>
          <dd>{approval.tool.kind}</dd>
        </div>
        <div>
          <dt>路径</dt>
          <dd>{approval.path ?? (approval.outsideProject ? "项目外（已隐藏）" : "无文件路径")}</dd>
        </div>
        <div>
          <dt>期限</dt>
          <dd>{expired ? "已过期，按拒绝处理" : `${remaining} 秒内决定，逾期按拒绝处理`}</dd>
        </div>
      </dl>
      {approval.deniedReason ? (
        <p className="mh-agent-approval-denied">
          {deniedLabels[approval.deniedReason] ?? "高风险操作"}
          ：服务端已硬性拒绝，即使点允许也不会执行。
        </p>
      ) : (
        <p>仅本次有效，不会记住选择；不决定则不执行。</p>
      )}
      <div className="mh-agent-approval-actions">
        <button
          className="mh-agent-accent"
          disabled={deciding || expired || !approvable}
          title={approvable ? undefined : "高风险或已过期请求不能放行"}
          onClick={() => onDecide(approval.id, "allow_once")}
        >
          允许一次
        </button>
        <button disabled={deciding || expired} onClick={() => onDecide(approval.id, "reject")}>
          拒绝
        </button>
        <button disabled={deciding || expired} onClick={() => onDecide(approval.id, "cancelled")}>
          取消
        </button>
      </div>
    </section>
  );
}
