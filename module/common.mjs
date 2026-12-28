/** Small things that every window needs. */

/** The folder that copies are kept in before something changes a whole character. */
export const BACKUPS = "قبل التحديث";

/** Everyone in the world who is a character, without groups and without those copies. */
export const characters = () => [...game.actors].filter(a => a.type === "character" && a.folder?.name !== BACKUPS);

/** Write a fault where it can be found, and say it on the screen. */
export function fault(error, say = error.message) {
  console.error("سرد |", error);
  if (say) ui.notifications.error(say);
}

/** A question with yes and no. The question is HTML, so escape the names in it. */
export const sure = (title, question, options = {}) => foundry.applications.api.DialogV2.confirm({
  classes: ["sard", "sard-dialog"], window: { title }, content: `<p>${question}</p>`, yes: { label: "نعم" }, no: { label: "لا" }, rejectClose: false, ...options
});

/** Run once the world is ready, or now if it already is. */
export const whenReady = run => game.ready ? run() : Hooks.once("ready", run);

/** Put something in Foundry's own column at the left edge, between the map's tools and the players, so nothing there covers anything else. */
export function edge(element) {
  const column = document.getElementById("ui-left-column-1");
  if (column) column.insertBefore(element, column.querySelector(":scope > #players"));
  else (document.getElementById("interface") ?? document.body).append(element);
}
