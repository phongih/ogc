// WS-8: the Tiptap long-text editor of the website — old light markup opens as a document, the
// toolbar writes ProseMirror JSON (never HTML), English starts from a copy of the Vietnamese.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SiteBlock, SiteRich } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { LangCtx } from "./websiteFields";
import { RichTextBlock } from "./websiteRich";

vi.mock("../App", () => ({ useSignedIn: () => ({ grant: "g" }) }));
afterEach(() => cleanup());
// ProseMirror measures the page; jsdom has no layout
const rect = () => ({
  x: 0,
  y: 0,
  top: 0,
  left: 0,
  bottom: 0,
  right: 0,
  width: 0,
  height: 0,
  toJSON: () => ({}),
});
const rects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
Object.assign(document, { elementFromPoint: () => null });
for (const P of [Range.prototype, Element.prototype, Text.prototype] as object[])
  Object.assign(P, { getClientRects: rects, getBoundingClientRect: rect });
type TextBlock = Extract<SiteBlock, { kind: "text" }>;

const mount = (b: TextBlock, lang: "vi" | "en", onChange = vi.fn()) => {
  render(
    <I18nProvider>
      <LangCtx.Provider value={lang}>
        <RichTextBlock b={b} onChange={onChange} />
      </LangCtx.Provider>
    </I18nProvider>,
  );
  return onChange;
};

describe("RichTextBlock", () => {
  it("opens a text saved before as a document and saves JSON with a heading", async () => {
    const onChange = mount(
      { id: "t", kind: "text", align: "left", text: { vi: "Xin **chào** các bạn", en: "" } },
      "vi",
    );
    const box = await screen.findByRole("textbox", { name: "Đoạn văn" });
    await waitFor(() => expect(box.querySelector("strong")?.textContent).toBe("chào"));
    expect(screen.getByRole("toolbar", { name: "Định dạng văn bản" })).toBeTruthy();
    for (const name of [
      "Tiêu đề",
      "In đậm",
      "In nghiêng",
      "Gạch chân",
      "Danh sách số",
      "Trích dẫn",
      "Chèn ảnh",
      "Hoàn tác",
    ])
      expect(screen.getByRole("button", { name })).toBeTruthy();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "Tiêu đề" }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const b = onChange.mock.calls.at(-1)![0] as TextBlock;
    const doc = b.rich!.vi as SiteRich;
    expect(doc.content[0]).toMatchObject({ type: "heading", attrs: { level: 2 } });
    expect(JSON.stringify(doc)).not.toContain("<");
    expect(b.rich!.en).toBeNull();
    expect(b.text.vi).toBe("Xin chào các bạn");
  });

  it("English: copy the Vietnamese document to translate", async () => {
    const vi1: SiteRich = {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Chào mừng" }] }],
    };
    const onChange = mount(
      {
        id: "t",
        kind: "text",
        align: "left",
        text: { vi: "Chào mừng", en: "" },
        rich: { vi: vi1, en: null },
      },
      "en",
    );
    expect(await screen.findByText(/Chưa có bản tiếng Anh/)).toBeTruthy();
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Chép bản tiếng Việt để dịch" }));
    const b = onChange.mock.calls.at(-1)![0] as TextBlock;
    expect(b.rich).toEqual({ vi: vi1, en: vi1 });
    expect(b.text.en).toBe("Chào mừng");
  });
});
