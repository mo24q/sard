/** What only the GM's computer needs. Players never download it. */
import { registerMigration } from "./migrate.mjs";
import { registerBridge } from "./bridge.mjs";
import { registerLibrary } from "./library.mjs";
import { registerLinks } from "./links.mjs";
import { registerMadar } from "./madar.mjs";
import { registerDock } from "./dock.mjs";

export function registerGm() {
  registerLibrary();
  registerBridge();
  registerLinks();
  registerMadar();
  registerMigration();
  registerDock();
  // It may have arrived after these were first drawn.
  if (ui.actors?.rendered) ui.actors.render();
  if (ui.chat?.rendered) for (const button of document.querySelectorAll("[data-bridge]")) {
    const message = game.messages.get(button.closest("[data-message-id]")?.dataset.messageId);
    if (message) ui.chat.updateMessage?.(message);
  }
}
