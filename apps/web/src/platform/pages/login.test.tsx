// OGC-ADR-052: an account in several organizations picks one at sign-in.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../i18n";
import { OrgChooser } from "./LoginPage";

describe("organization chooser", () => {
  it("lists the organizations (a neutral label when the name is unknown) and signs in to the pick", async () => {
    const pick = vi.fn();
    const cancel = vi.fn();
    render(
      <I18nProvider>
        <OrgChooser
          orgs={[
            { orgId: "11111111-1111-4111-8111-111111111111", orgName: "Anh Ngữ London" },
            { orgId: "22222222-2222-4222-8222-222222222222", orgName: null },
          ]}
          busy={false}
          onPick={pick}
          onCancel={cancel}
        />
      </I18nProvider>,
    );
    expect(screen.getByRole("heading", { name: "Chọn tổ chức" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Tổ chức 22222222/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Anh Ngữ London/ }));
    expect(pick).toHaveBeenCalledWith("11111111-1111-4111-8111-111111111111");
    await userEvent.click(screen.getByRole("button", { name: "Dùng tài khoản Google khác" }));
    expect(cancel).toHaveBeenCalled();
  });
});
