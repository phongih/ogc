// SI-1b (OGC-ADR-086): the SMTP mailer — the conversation with the server, the message, failures.
import net from "node:net";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { smtpMailer, smtpMessage } from "./smtpMail.js";

let server: net.Server | null = null;
afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

/** A tiny SMTP server: records the commands; `refuse` makes AUTH fail. */
function fake(refuse = false) {
  const seen: string[] = [];
  let data = "";
  server = net.createServer((c) => {
    let inData = false;
    let buf = "";
    c.write("220 smtp.test ready\r\n");
    c.on("data", (d) => {
      buf += d.toString();
      if (inData) {
        if (!buf.endsWith("\r\n.\r\n")) return;
        data = buf;
        buf = "";
        inData = false;
        c.write("250 2.0.0 OK queued\r\n");
        return;
      }
      for (;;) {
        const i = buf.indexOf("\r\n");
        if (i < 0) break;
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        seen.push(line);
        if (line.startsWith("EHLO"))
          c.write("250-smtp.test\r\n250-AUTH PLAIN LOGIN\r\n250 SMTPUTF8\r\n");
        else if (line.startsWith("AUTH"))
          c.write(
            refuse ? "535 5.7.8 Username and Password not accepted\r\n" : "235 2.7.0 Accepted\r\n",
          );
        else if (line.startsWith("MAIL") || line.startsWith("RCPT")) c.write("250 2.1.0 OK\r\n");
        else if (line === "DATA") {
          inData = true;
          c.write("354 Go ahead\r\n");
        } else if (line === "QUIT") c.end("221 2.0.0 closing\r\n");
      }
    });
  });
  return new Promise<{ port: number; seen: string[]; data: () => string }>((r) =>
    server!.listen(0, "127.0.0.1", () =>
      r({ port: (server!.address() as AddressInfo).port, seen, data: () => data }),
    ),
  );
}

describe("SMTP mailer (Google Workspace app password)", () => {
  it("signs in with AUTH PLAIN, sends one message from the mailbox, quits", async () => {
    const f = await fake();
    const m = smtpMailer({
      host: "smtp.test",
      port: f.port,
      user: "ogc@eduos.vn",
      pass: "abcdabcdabcdabcd",
      from: "OGC <ogc@eduos.vn>",
      connect: () => net.connect(f.port, "127.0.0.1"),
    });
    expect(
      await m.send("me@yahoo.com", "Mã đăng nhập OGC: 123456", "Mã: 123456", "<p>123456</p>"),
    ).toBe(true);
    expect(f.seen.map((l) => l.split(" ")[0])).toEqual([
      "EHLO",
      "AUTH",
      "MAIL",
      "RCPT",
      "DATA",
      "QUIT",
    ]);
    expect(Buffer.from(f.seen[1]!.split(" ")[2]!, "base64").toString()).toBe(
      "\u0000ogc@eduos.vn\u0000abcdabcdabcdabcd",
    );
    expect(f.seen[2]).toBe("MAIL FROM:<ogc@eduos.vn>");
    expect(f.seen[3]).toBe("RCPT TO:<me@yahoo.com>");
    expect(f.data()).toContain("From: OGC <ogc@eduos.vn>");
    expect(f.data()).toContain(
      `Subject: =?UTF-8?B?${Buffer.from("Mã đăng nhập OGC: 123456").toString("base64")}?=`,
    );
  });

  it("a refused password is a failed send (no throw); a bad recipient is never sent", async () => {
    const f = await fake(true);
    const m = smtpMailer({
      host: "smtp.test",
      port: f.port,
      user: "u@x.vn",
      pass: "p",
      from: "u@x.vn",
      connect: () => net.connect(f.port, "127.0.0.1"),
    });
    expect(await m.send("me@yahoo.com", "s", "t", "h")).toBe(false);
    expect(f.seen.some((l) => l.startsWith("MAIL"))).toBe(false);
    expect(await m.send("me@yahoo.com\r\nBcc: x@y.z", "s", "t", "h")).toBe(false);
  });

  it("the message is multipart text + HTML in base64 with UTF-8 headers", () => {
    const msg = smtpMessage({
      fromName: "OGC",
      fromAddr: "ogc@eduos.vn",
      to: "a@b.vn",
      subject: "Xin chào",
      text: "chào",
      html: "<b>chào</b>",
      date: new Date(0),
      id: "abc",
    });
    expect(msg).toContain('Content-Type: multipart/alternative; boundary="ogc-abc"');
    expect(msg).toContain(Buffer.from("chào").toString("base64"));
    expect(msg).toContain("Message-ID: <abc@eduos.vn>");
    expect(msg.split("\r\n").every((l) => l.length <= 78)).toBe(true);
  });
});
