import { CaretDown, Globe, Lock, Users, UserPlus } from "@phosphor-icons/react";
import type { LocalShareAudience, LocalShareSnapshot } from "@hyperframes/studio-server";
import { Menu, MenuRadioGroup, MenuRadioItem } from "../ui";
import { isAudience } from "./localShareClient";
import type { QuickShareModel } from "./useQuickShare";

const AUDIENCES = {
  public: { label: "任何持有链接的人", detail: "你发送链接给的任何人", icon: Globe },
  team: {
    label: "此工作区中的任何人",
    detail: "你已登录工作区中的成员",
    icon: Users,
  },
  invite: {
    label: "仅受邀人员",
    detail: "你在「管理分享」中添加的人员",
    icon: UserPlus,
  },
  private: { label: "仅你", detail: "只有你能访问此分享", icon: Lock },
};
export const audienceLabel = (audience: LocalShareAudience) => AUDIENCES[audience].label;

export function ShareAudience({
  model,
  snapshot,
}: {
  model: QuickShareModel;
  snapshot: LocalShareSnapshot;
}) {
  const selected = model.audience ? AUDIENCES[model.audience] : null;
  const Icon = selected?.icon ?? Lock;
  const space = snapshot.spaces.find((item) => item.id === model.spaceId);
  const choices: LocalShareAudience[] = ["public", "team", "invite"];
  if (snapshot.share.state !== "not_shared") choices.push("private");
  return (
    <Menu
      aria-label="谁可以访问"
      className="w-80 max-w-[calc(100vw-2rem)] rounded-xl p-1.5"
      trigger={
        <button
          type="button"
          aria-label="谁可以访问"
          disabled={model.busy || snapshot.share.state === "unavailable"}
          className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-1.5 py-1.5 text-left text-step-13 hover:bg-hover disabled:opacity-40"
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-press text-text-2">
            <Icon size={16} aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1 font-semibold">
            {selected?.label ?? "选择谁可以访问"}
          </span>
          <CaretDown size={14} aria-hidden="true" />
        </button>
      }
    >
      <MenuRadioGroup
        value={model.audience}
        onValueChange={(value) => {
          if (isAudience(value)) model.setAudience(value);
        }}
      >
        {choices.map((value) => {
          const option = AUDIENCES[value];
          const OptionIcon = option.icon;
          const needsPro = requiresPro(space, value, snapshot.share.audience);
          return (
            <MenuRadioItem
              key={value}
              value={value}
              closeOnClick
              disabled={
                model.busy ||
                (!space?.audiences.includes(value) && value !== snapshot.share.audience)
              }
              className="h-auto min-h-12 rounded-lg px-2 py-2 text-step-13"
            >
              <span className="flex items-center gap-2.5">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-press text-text-2">
                  <OptionIcon size={15} aria-hidden="true" />
                </span>
                <span className="min-w-0 leading-snug">
                  <span className="flex items-center gap-2 font-semibold">
                    {option.label}
                    {needsPro ? (
                      <span className="rounded bg-press px-1.5 py-0.5 text-step-10 font-semibold">
                        Pro
                      </span>
                    ) : null}
                  </span>
                  <span className="block whitespace-normal text-step-11 text-text-3">
                    {needsPro ? "升级到 Pro 以使用此选项" : option.detail}
                  </span>
                </span>
              </span>
            </MenuRadioItem>
          );
        })}
      </MenuRadioGroup>
      {space?.plan === "free" &&
      (!space.audiences.includes("team") || !space.audiences.includes("invite")) ? (
        <p className="mx-2 mt-1 border-t border-border px-1 py-2 text-step-11 text-text-2">
          免费版包含链接分享。升级到 Pro 可使用工作区分享与仅邀请分享。
        </p>
      ) : null}
    </Menu>
  );
}

function requiresPro(
  space: LocalShareSnapshot["spaces"][number] | undefined,
  value: LocalShareAudience,
  current: LocalShareAudience | null,
) {
  return (
    space?.plan === "free" &&
    !space.audiences.includes(value) &&
    value !== current &&
    (value === "team" || value === "invite")
  );
}
