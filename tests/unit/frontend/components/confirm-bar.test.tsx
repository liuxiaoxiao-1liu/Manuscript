// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConfirmBar } from "../../../../app/features/write/write-ui";

afterEach(() => {
  cleanup();
});

describe("ConfirmBar 可访问性（03-frontend §11）", () => {
  it("渲染 alertdialog，出现时焦点落在确认按钮，点击确认触发回调", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmBar
        message="确认移除成员？"
        pending={false}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    const dialog = screen.getByRole("alertdialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    const confirm = screen.getByRole("button", { name: "确认" });
    expect(document.activeElement).toBe(confirm);

    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("按 Esc 视为取消，提交中禁用两个按钮", () => {
    const onCancel = vi.fn();
    const { rerender } = render(
      <ConfirmBar
        message="确认？"
        pending={false}
        onConfirm={() => undefined}
        onCancel={onCancel}
      />,
    );

    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);

    rerender(
      <ConfirmBar
        message="确认？"
        pending={true}
        onConfirm={() => undefined}
        onCancel={onCancel}
      />,
    );
    expect(screen.getByRole("button", { name: "确认" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "取消" }).hasAttribute("disabled")).toBe(true);
  });
});
