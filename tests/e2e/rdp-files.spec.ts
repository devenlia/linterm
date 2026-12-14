import { mkdtempSync, promises as fs, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { selfSignedCert, startFakeRdp } from "../support/fakeRdp";
import { onPath } from "../support/platform";
import { expect, launch, tempUserData, test } from "./helpers";

test.skip(!onPath("openssl"), "needs openssl for the test certificate");

/**
 * The fake server never completes an RDP connection, so these tests use a stand-in for
 * IronRDP's file transfer (window.__lintermRdp in test mode) and check what LinTerm does around
 * it: Ctrl+V, pasted and dropped files, the save bar and the files written to disk.
 */
async function openRdp(port: number): Promise<{ app: ElectronApplication; page: Page; termId: string }> {
  const ud = tempUserData({ updateCheck: "off", rdpCaptureSystemKeys: false });
  await fs.writeFile(
    join(ud, "sessions.json"),
    JSON.stringify({
      version: 1,
      openFolders: [],
      tree: [
        {
          id: "r1",
          kind: "session",
          name: "Windows",
          config: { protocol: "rdp", host: "127.0.0.1", port, username: "alice", auth: "password", color: "blue", keepaliveSec: 30, rdpClipboard: true },
        },
      ],
    }),
  );
  const { app, page } = await launch(ud);
  await page.getByTestId("tree-item-Windows").dblclick();
  await page.getByTestId("prompt-password").fill("secret");
  await page.getByTestId("prompt-submit").click();
  await page.getByTestId("hostkey-accept").click();
  await expect
    .poll(() => page.evaluate<boolean>(`!!document.querySelector('iron-remote-desktop')?.shadowRoot?.querySelector('canvas')`), { timeout: 15_000 })
    .toBe(true);
  const testId = await page.locator('[data-testid^="pane-"]').first().getAttribute("data-testid");
  // Show the remote desktop as after a completed connection
  await page.evaluate(`(() => {
    document.querySelector('[data-testid="rdp-overlay"]').style.display = 'none'
    const canvas = document.querySelector('iron-remote-desktop').shadowRoot.querySelector('canvas')
    canvas.closest('.screen-wrapper')?.classList.remove('hidden')
  })()`);
  return { app, page, termId: testId!.slice("pane-".length) };
}

// Runs in the page (the test project has no DOM types)
const fakeFiles = (page: Page, termId: string, remote: unknown[]): Promise<void> =>
  page.evaluate(`window.__lintermRdp.fakeFiles(${JSON.stringify(termId)}, ${JSON.stringify(remote)})`);
const rdpLog = (page: Page): Promise<string[]> => page.evaluate<string[]>("window.__lintermRdp.log()");

test("RDP: save files copied on the remote computer into a local folder", async () => {
  const { key, cert } = selfSignedCert("win-files");
  const server = await startFakeRdp({ protocol: 2, key, cert });
  const { app, page, termId } = await openRdp(server.port);
  const target = mkdtempSync(join(tmpdir(), "linterm-rdp-save-"));
  writeFileSync(join(target, "report.txt"), "existing");
  try {
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog;
    }, target);
    await fakeFiles(page, termId, [
      { name: "report.txt", content: "remote report" },
      { name: "docs", isDirectory: true },
      { name: "a.txt", path: "docs", content: "A" },
      { name: "evil.txt", path: "..\\..", content: "E" },
    ]);
    const bar = page.getByTestId("rdp-remote-files");
    await expect(bar).toContainText("2 items were copied on the remote computer.");
    await page.getByTestId("rdp-save-files").click();
    await expect(bar).toHaveCount(0);
    await expect(page.getByText(`2 items saved to ${target}.`)).toBeVisible();
    // Existing files stay, names from the server cannot leave the folder
    expect(readFileSync(join(target, "report.txt"), "utf8")).toBe("existing");
    expect(readFileSync(join(target, "report-2.txt"), "utf8")).toBe("remote report");
    expect(readFileSync(join(target, "docs", "a.txt"), "utf8")).toBe("A");
    expect(readFileSync(join(target, "_", "_", "evil.txt"), "utf8")).toBe("E");
    expect((await fs.readdir(target)).sort()).toEqual(["_", "docs", "report-2.txt", "report.txt"]);
  } finally {
    await app.close();
    await server.close();
  }
});

test("RDP: Ctrl+V offers local files to the remote computer and pastes them there", async () => {
  const { key, cert } = selfSignedCert("win-paste");
  const server = await startFakeRdp({ protocol: 2, key, cert });
  const { app, page, termId } = await openRdp(server.port);
  try {
    await fakeFiles(page, termId, []);
    await page.evaluate(`document.querySelector('iron-remote-desktop').shadowRoot.querySelector('canvas').focus()`);

    // Text on the clipboard: offered to the remote computer, then Ctrl+V goes there
    await app.evaluate(({ clipboard }) => clipboard.writeText("plain text"));
    await page.keyboard.press("Control+v");
    await expect.poll(() => rdpLog(page)).toEqual(["offer:plain text", "ctrlV"]);

    // Files on the clipboard (as a file manager puts them there): offered first, then pasted
    await page.evaluate(`(() => {
      const canvas = document.querySelector('iron-remote-desktop').shadowRoot.querySelector('canvas')
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', ctrlKey: true, bubbles: true, composed: true, cancelable: true }))
      const data = new DataTransfer()
      data.items.add(new File(['one'], 'one.txt'))
      data.items.add(new File(['two'], 'two.txt'))
      canvas.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, composed: true, cancelable: true }))
    })()`);
    await expect.poll(() => rdpLog(page)).toEqual(["offer:plain text", "ctrlV", "upload:one.txt,two.txt", "ctrlV"]);

    // Dropped files are offered; the user pastes them on the remote computer
    await page.evaluate(`(() => {
      const data = new DataTransfer()
      data.items.add(new File(['dropped'], 'dropped.txt'))
      document.querySelector('[data-testid="rdp-host"]').dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }))
    })()`);
    await expect.poll(() => rdpLog(page)).toEqual(["offer:plain text", "ctrlV", "upload:one.txt,two.txt", "ctrlV", "upload:dropped.txt"]);
    await expect(page.getByText("1 item is ready on the remote computer.")).toBeVisible();
  } finally {
    await app.close();
    await server.close();
  }
});

test("RDP: a right-click pastes the text copied locally, not the old remote clipboard", async () => {
  const { key, cert } = selfSignedCert("win-rightclick");
  const server = await startFakeRdp({ protocol: 2, key, cert });
  const { app, page, termId } = await openRdp(server.port);
  try {
    await fakeFiles(page, termId, []);
    // What the remote desktop had been offered when each mouse button reached it
    await page.evaluate(`(() => {
      window.__seen = []
      const canvas = document.querySelector('iron-remote-desktop').shadowRoot.querySelector('canvas')
      for (const type of ['mousedown', 'mouseup']) canvas.addEventListener(type, (ev) => window.__seen.push(type + ev.button + ':' + window.__lintermRdp.log().join('|')))
    })()`);
    const seen = (): Promise<string[]> => page.evaluate<string[]>("window.__seen");
    const canvas = page.locator("iron-remote-desktop canvas");

    // Copied locally (e.g. in an editor): offered and accepted before the click reaches the remote computer
    await app.evaluate(({ clipboard }) => clipboard.writeText("Get-Service"));
    await canvas.click({ button: "right" });
    await expect.poll(seen).toEqual(["mousedown2:offer:Get-Service", "mouseup2:offer:Get-Service"]);

    // Unchanged clipboard: not offered again
    await canvas.click({ button: "right" });
    await expect.poll(seen).toHaveLength(4);
    expect(await rdpLog(page)).toEqual(["offer:Get-Service"]);

    // The browser clipboard API reads the local clipboard through the main process
    await app.evaluate(({ clipboard }) => clipboard.writeText("Get-Process"));
    expect(await page.evaluate<string>("navigator.clipboard.read().then((items) => items[0].getType('text/plain')).then((b) => b.text())")).toBe(
      "Get-Process",
    );
    await canvas.click({ button: "right" });
    await expect.poll(() => rdpLog(page)).toEqual(["offer:Get-Service", "offer:Get-Process"]);
  } finally {
    await app.close();
    await server.close();
  }
});
