// SI-1 (OGC-ADR-086): the browser's half of Microsoft 365 sign-in (PKCE, organizations endpoint,
// the state checked on the way back) and the e-mail code form.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { finishMicrosoft, microsoftUrl } from "../microsoftAuth";
import { EmailCodeForm } from "./LoginPage";

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

describe("Microsoft 365 sign-in (browser half)", () => {
  it("asks the organizations endpoint for a code with PKCE, and accepts it back only with the same state", async () => {
    const u = new URL(await microsoftUrl("44444444-4444-4444-8444-444444444444"));
    expect(u.origin + u.pathname).toBe(
      "https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize",
    );
    expect(Object.fromEntries(u.searchParams)).toMatchObject({
      client_id: "44444444-4444-4444-8444-444444444444",
      response_type: "code",
      redirect_uri: `${window.location.origin}/login/microsoft`,
      scope: "openid profile email",
      code_challenge_method: "S256",
      prompt: "select_account",
    });
    const state = u.searchParams.get("state")!;
    // another state: refused, and the saved verifier is gone
    expect(finishMicrosoft(new URLSearchParams({ code: "abc", state: "other" }))).toBe("mismatch");
    await microsoftUrl("44444444-4444-4444-8444-444444444444");
    const again = JSON.parse(sessionStorage.getItem("ogc.microsoftAuth")!) as {
      state: string;
      verifier: string;
    };
    const back = finishMicrosoft(new URLSearchParams({ code: "abc", state: again.state }));
    expect(back).toEqual({ code: "abc", codeVerifier: again.verifier });
    expect(again.verifier).toMatch(/^[A-Za-z0-9]{64}$/);
    expect(state).not.toBe(again.state);
    expect(finishMicrosoft(new URLSearchParams({ error: "access_denied" }))).toBe("refused");
  });
});

describe("e-mail code form", () => {
  it("sends a code to the address, then signs in with the 6 digits", async () => {
    const start = vi.spyOn(platformApi, "emailStart").mockResolvedValue(undefined);
    const onCode = vi.fn();
    render(
      <I18nProvider>
        <QueryClientProvider client={new QueryClient()}>
          <EmailCodeForm busy={false} onCode={onCode} />
        </QueryClientProvider>
      </I18nProvider>,
    );
    await userEvent.type(screen.getByLabelText(/e-mail/i), "Me@Yahoo.com");
    await userEvent.click(screen.getByRole("button", { name: /Gửi mã cho tôi|Send me a code/ }));
    expect(start).toHaveBeenCalledWith("me@yahoo.com");
    expect(await screen.findByText(/me@yahoo.com/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/^(Mã|Code)$/), "12a3456");
    await userEvent.click(screen.getByRole("button", { name: /^(Đăng nhập|Sign in)$/ }));
    expect(onCode).toHaveBeenCalledWith("me@yahoo.com", "123456");
    expect(screen.getByRole("button", { name: /Gửi lại sau|Send again in/ })).toBeDisabled();
  });
});
