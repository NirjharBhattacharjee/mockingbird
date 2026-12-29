import type { Page } from "./browser.ts";

/** The side panel's Side chat tab, as the page's browser tests find and drive it. */

/** Selectors: the button that names the chat on screen and opens the menu of them all, and New chat. */
export const MENU = `#side-chat [data-chats] [aria-haspopup='menu']`;
export const NEW = `#side-chat [data-chats] button:last-of-type`;

/** A page expression: the name of the chat on screen, or undefined with none. */
export const CHAT = `document.querySelector("${MENU}")?.textContent`;

/** Presses New chat and waits for the chat it makes, whose name isn't the one on screen before. */
export async function newChat(page: Page) {
  const was = await page.eval<string | undefined>(CHAT);
  await page.click("New chat", NEW);
  await page.until(
    `${CHAT}?.startsWith("New chat") && ${CHAT} !== ${JSON.stringify(was) ?? "undefined"} && document.querySelector("#side-chat #side-message")`,
  );
}

/** Opens the menu of side chats, as the keyboard does: a scripted click doesn't. */
export async function openMenu(page: Page) {
  await page.until(`document.querySelector("${MENU}")`);
  await page.eval(
    `document.querySelector("${MENU}").focus(), document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }))`,
  );
  await page.until(`document.querySelector('[role="menu"]')`);
}
