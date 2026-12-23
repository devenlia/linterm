import { promises as fs } from "node:fs";
import { join } from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { selfSignedCert, startFakeRdp } from "../support/fakeRdp";
import { onPath } from "../support/platform";
import { expect, launch, tempUserData, test } from "./helpers";

test.skip(!onPath("openssl"), "needs openssl for the test certificate");

/** The keyboard lock only takes effect in HTML fullscreen of the document (see rdpKeyboard.ts) */
// Runs in the page (the test project has no DOM types)
const captured = (page: Page): Promise<boolean> =>
  page.evaluate<boolean>(
    "document.fullscreenElement === document.documentElement",
  );
/**
 * The fake server never finishes the connection, so the viewer stays hidden behind the
 * "Connecting" overlay. Show it as IronRDP does once connected and focus its canvas, as a
 * click into the remote desktop does.
 */
const focusRemote = async (page: Page): Promise<void> => {
  const focused = await page.evaluate<boolean>(`(() => {
    const canvas = document.querySelector('[data-testid="rdp-host"] iron-remote-desktop')?.shadowRoot?.querySelector('canvas')
    if (!canvas) return false
    canvas.closest('.screen-wrapper')?.classList.remove('hidden')
    canvas.focus()
    return canvas.getRootNode().activeElement === canvas
  })()`);
  expect(focused).toBe(true);
};
const windowState = (
  app: ElectronApplication,
): Promise<{ fullScreen: boolean; width: number; height: number }> =>
  app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!;
    const { width, height } = w.getBounds();
    return { fullScreen: w.isFullScreen(), width, height };
  });

async function openRdp(
  port: number,
  settings: Record<string, unknown> = {},
): Promise<{ app: ElectronApplication; page: Page; errors: string[] }> {
  const ud = tempUserData({ updateCheck: "off", ...settings });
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
          config: {
            protocol: "rdp",
            host: "127.0.0.1",
            port,
            username: "alice",
            auth: "password",
            color: "blue",
            keepaliveSec: 30,
            rdpResolution: "dynamic",
            rdpClipboard: true,
            rdpShareHome: false,
          },
        },
      ],
    }),
  );
  const launched = await launch(ud);
  const { page } = launched;
  await page.getByTestId("tree-item-Windows").dblclick();
  await page.getByTestId("prompt-password").fill("secret");
  await page.getByTestId("prompt-submit").click();
  await page.getByTestId("hostkey-accept").click();
  // The viewer exists while IronRDP waits for the server
  await expect
    .poll(
      () =>
        page.evaluate<boolean>(
          `!!document.querySelector('iron-remote-desktop')?.shadowRoot?.querySelector('canvas')`,
        ),
      { timeout: 15_000 },
    )
    .toBe(true);
  return launched;
}

test("RDP: system keys go to the remote desktop while it has the focus", async () => {
  const { key, cert } = selfSignedCert("win-keys");
  const server = await startFakeRdp({ protocol: 2, key, cert });
  const { app, page, errors } = await openRdp(server.port);
  try {
    const before = await windowState(app);
    expect(await captured(page)).toBe(false);

    await focusRemote(page);
    await expect.poll(() => captured(page)).toBe(true);
    // The lock does not change the window: no fullscreen, same size
    expect(await windowState(app)).toEqual(before);
    // Escape goes to the remote desktop and does not end the capture
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    expect(await captured(page)).toBe(true);
    // The app looks the same: the sidebar stays visible
    await expect(page.getByTestId("tree-item-Windows")).toBeVisible();

    // Focus outside the remote desktop releases the keys
    await page.getByTestId("tree-item-Windows").click();
    await expect.poll(() => captured(page)).toBe(false);

    // Focusing the remote desktop again captures them; closing the tab releases them
    await focusRemote(page);
    await expect.poll(() => captured(page)).toBe(true);
    await page.getByTestId("tab-0").hover();
    await page.getByTestId("tab-close-0").click();
    await expect(page.getByTestId("rdp-host")).toHaveCount(0);
    await expect.poll(() => captured(page)).toBe(false);
    expect(await windowState(app)).toEqual(before);

    const realErrors = errors.filter(
      (e) => !/WebSocket|wasm|IronRDP|rdp/i.test(e),
    );
    expect(realErrors).toEqual([]);
  } finally {
    await app.close();
    await server.close();
  }
});

test("RDP: system keys stay local when the setting is turned off", async () => {
  const { key, cert } = selfSignedCert("win-keys-off");
  const server = await startFakeRdp({ protocol: 2, key, cert });
  const { app, page } = await openRdp(server.port, {
    rdpCaptureSystemKeys: false,
  });
  try {
    await focusRemote(page);
    await page.waitForTimeout(500);
    expect(await captured(page)).toBe(false);
  } finally {
    await app.close();
    await server.close();
  }
});

test("RDP: no border around the remote desktop while it has the focus", async () => {
  const { key, cert } = selfSignedCert("win-border");
  const server = await startFakeRdp({ protocol: 2, key, cert });
  const { app, page } = await openRdp(server.port);
  try {
    // A key press before focusing makes Chromium draw its own focus outline as well
    await page.keyboard.press("Shift");
    await focusRemote(page);
    const outlines = await page.evaluate<string[]>(`(() => {
      const root = document.querySelector('iron-remote-desktop').shadowRoot
      return ['.screen-wrapper', 'canvas'].map((s) => getComputedStyle(root.querySelector(s)).outlineStyle)
    })()`);
    expect(outlines).toEqual(["none", "none"]);
  } finally {
    await app.close();
    await server.close();
  }
});
