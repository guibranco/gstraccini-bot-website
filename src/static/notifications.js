/**
 * Creates a plain (non-link) item for the notifications list, e.g. loading or empty states.
 * @param {string} text - Text to display.
 * @param {string} [className] - CSS class for the item.
 * @returns {HTMLLIElement} The list item.
 */
function createMenuItem(text, className = "notifications-empty") {
  const item = document.createElement("li");
  item.className = className;
  item.textContent = text;
  return item;
}

/**
 * Font Awesome icon per notification type; others use the bell.
 */
const NOTIFICATION_ICONS = new Map([
  ["pull_request_ready_to_merge", "fa-code-merge"],
  ["dependency_problem", "fa-box-open"],
  ["integration_error", "fa-key"],
  ["workflow_run_approval", "fa-user-check"],
  ["merge_conflict", "fa-code-compare"],
]);

/**
 * Where a notification without its own link leads, by type.
 */
const NOTIFICATION_FALLBACK_URLS = new Map([
  ["integration_error", "/integrations.php"],
]);

/**
 * Sequences flagged as read in this page, so a list fetched before the API
 * caught up doesn't bring them back into the popup.
 */
const locallyReadNotifications = new Set();

/**
 * Flags notifications as read. Uses keepalive so the request still completes
 * when the click navigates away from the page. Shared with notifications-page.js,
 * which listens for the "notifications:read" event it dispatches.
 * @param {number[]} sequences - Notification sequences.
 * @returns {Promise<number[]>} The sequences the API confirmed (or had already read).
 */
function markNotificationsRead(sequences) {
  const valid = sequences.filter((s) => Number.isInteger(s) && s > 0);
  valid.forEach((s) => locallyReadNotifications.add(s));
  // Lets notifications.php move them to its Read tab straight away.
  document.dispatchEvent(
    new CustomEvent("notifications:read", { detail: valid })
  );

  return Promise.all(
    valid.map((sequence) =>
      fetch(`/api/v1/notifications/${sequence}/read`, {
        method: "POST",
        headers: { Accept: "application/json" },
        keepalive: true,
      })
        .then((response) => {
          // 404: already read (e.g. in another tab), which is what we wanted.
          if (response.ok || response.status === 404) {
            return sequence;
          }
          locallyReadNotifications.delete(sequence);
          console.error(
            `Couldn't mark notification ${sequence} as read: HTTP ${response.status}`
          );
          return null;
        })
        .catch((error) => {
          locallyReadNotifications.delete(sequence);
          console.error(
            `Couldn't mark notification ${sequence} as read:`,
            error
          );
          return null;
        })
    )
  ).then((results) => results.filter((s) => s !== null));
}

/**
 * Creates a Facebook-style notification row: round icon, title, and a muted meta line.
 * Links to GitHub open in a new tab; links within the site (e.g. Integrations) don't.
 * @param {string} href - Link destination.
 * @param {string} title - Notification title.
 * @param {string} meta - Secondary line (repository, collapsed count).
 * @param {string} [type] - Notification type, for its icon.
 * @param {Function} [onOpen] - Called when the notification is clicked.
 * @returns {HTMLLIElement} The list item.
 */
function createNotificationItem(href, title, meta, type, onOpen) {
  const item = document.createElement("li");

  const link = document.createElement("a");
  link.className = "notification-item";
  link.href = href;
  if (!href.startsWith("/")) {
    link.target = "_blank";
    link.rel = "noopener noreferrer";
  }
  link.setAttribute("aria-label", `Notification: ${title}`);

  const icon = document.createElement("span");
  icon.className = "notification-icon";
  icon.setAttribute("aria-hidden", "true");
  const iconGlyph = document.createElement("i");
  iconGlyph.className = `fas ${NOTIFICATION_ICONS.get(type) || "fa-bell"}`;
  icon.appendChild(iconGlyph);

  const body = document.createElement("span");
  body.className = "notification-body";

  const titleElement = document.createElement("span");
  titleElement.className = "notification-title d-block";
  titleElement.textContent = title;
  body.appendChild(titleElement);

  if (meta) {
    const metaElement = document.createElement("span");
    metaElement.className = "notification-meta d-block";
    metaElement.textContent = meta;
    body.appendChild(metaElement);
  }

  link.append(icon, body);
  if (onOpen) {
    // auxclick covers the middle button, which opens the link in a new tab too.
    link.addEventListener("click", onOpen);
    link.addEventListener("auxclick", (event) => {
      if (event.button === 1) onOpen(event);
    });
  }
  item.appendChild(link);
  return item;
}

/**
 * Replaces the list content with an error item.
 * @param {string} message - Error message to display.
 */
function showNotificationsError(message) {
  const notificationsMenu = document.getElementById("notificationsMenu");
  notificationsMenu.replaceChildren(
    createMenuItem(message, "notifications-error text-bg-danger")
  );
}

/**
 * Fetches the signed-in user's notifications and renders them in the dropdown.
 */
function fetchNotifications() {
  fetch("/api/v1/notifications")
    .then((response) => response.json())
    .then((data) => {
      if (data.error) {
        console.error("Error fetching notifications:", data.error);
        showNotificationsError(data.error);
      } else {
        processNotifications(data);
      }
    })
    .catch((error) => {
      console.error("Error:", error);
      showNotificationsError("Failed to load notifications.");
    });
}

/**
 * Keeps only one notification per type per repository for the popup.
 * The API returns notifications newest first, so the first one seen for each
 * type/repository pair is the latest; the others are counted as collapsed.
 * @param {Array<object>} notifications - Notifications from the API.
 * @returns {Array<{notification: object, collapsed: number, sequences: number[]}>} One entry per type/repository pair.
 */
function groupNotificationsByTypeAndRepository(notifications) {
  const groups = new Map();

  notifications.forEach((notification) => {
    if (!notification || typeof notification !== "object") {
      console.warn("Skipping malformed notification:", notification);
      return;
    }

    const key = [
      notification.type ?? "",
      notification.repositoryOwner ?? "",
      notification.repositoryName ?? "",
    ]
      .join("\u0000")
      .toLowerCase();

    const group = groups.get(key);
    if (group) {
      group.collapsed += 1;
      group.sequences.push(notification.sequence);
    } else {
      groups.set(key, {
        notification,
        collapsed: 0,
        sequences: [notification.sequence],
      });
    }
  });

  return Array.from(groups.values());
}

/**
 * Returns a safe http(s) URL for a notification link, or "#" when missing or invalid.
 * The URL is not re-encoded, so existing escapes (e.g. %3A) are preserved.
 * @param {unknown} url - URL from the API.
 * @returns {string} The URL to use as the link href.
 */
function toSafeHref(url) {
  if (typeof url !== "string" || url === "") {
    return "#";
  }
  try {
    const parsed = new URL(url, window.location.origin);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed.href
      : "#";
  } catch (error) {
    console.warn("Ignoring invalid notification URL:", url, error);
    return "#";
  }
}

/**
 * Renders notifications from the GStraccini API in the header dropdown list.
 * @param {Array<{title: string, url: string, repositoryOwner: string, repositoryName: string}>} notifications - Notifications to render.
 */
function processNotifications(notifications) {
  const notificationsMenu = document.getElementById("notificationsMenu");

  notificationsMenu.replaceChildren();

  if (!Array.isArray(notifications)) {
    console.error("Unexpected notifications payload:", notifications);
    showNotificationsError("Failed to load notifications.");
    setNotificationCount(0);
    return;
  }

  // Read ones live on notifications.php only; drop any flagged in this page
  // that the API hasn't caught up with yet.
  const unread = notifications.filter(
    (n) => n && n.isRead !== true && !locallyReadNotifications.has(n.sequence)
  );
  let remaining = unread.length;

  if (remaining === 0) {
    notificationsMenu.appendChild(createMenuItem("No new notifications."));
    setNotificationCount(0);
    return;
  }

  // Items come from the GStraccini API (via /api/v1/notifications), not straight from GitHub:
  // { type, title, url, repositoryOwner, repositoryName, ... }, newest first.
  // The popup shows one unread per type per repository; the full list, read
  // ones included, is on notifications.php.
  // Clicking one opens it and flags it (and those it collapses) as read: it
  // leaves the popup and moves to the Read tab of notifications.php.
  groupNotificationsByTypeAndRepository(unread).forEach(
    ({ notification, collapsed, sequences }) => {
      const title =
        typeof notification.title === "string" && notification.title !== ""
          ? notification.title
          : "(untitled)";
      const repo = [notification.repositoryOwner, notification.repositoryName]
        .filter(Boolean)
        .join("/");
      const meta = [repo, collapsed > 0 ? `+${collapsed} more` : ""]
        .filter(Boolean)
        .join(" · ");
      const ownHref = toSafeHref(notification.url);
      const href =
        ownHref === "#"
          ? NOTIFICATION_FALLBACK_URLS.get(notification.type) || "#"
          : ownHref;

      const item = createNotificationItem(
        href,
        title,
        meta,
        notification.type,
        () => {
          if (!item.isConnected || item.dataset.opened) return;
          item.dataset.opened = "true";
          markNotificationsRead(sequences).catch((error) => {
            console.error("Error marking notifications as read:", error);
          });
          remaining -= sequences.length;
          setNotificationCount(remaining);
          // Removed after the click has followed the link, not while it is handled.
          setTimeout(() => {
            item.remove();
            if (notificationsMenu.childElementCount === 0) {
              notificationsMenu.appendChild(
                createMenuItem("No new notifications.")
              );
            }
          }, 0);
        }
      );
      notificationsMenu.appendChild(item);
    }
  );
  setNotificationCount(remaining);
}

/**
 * Shows the unread count on the bell, or nothing when there are none.
 * @param {number} count - Unread notifications.
 */
function setNotificationCount(count) {
  const notificationCount = document.getElementById("notification-count");
  if (notificationCount) {
    let text = "";
    if (count > 9) {
      text = "9+";
    } else if (count > 0) {
      text = String(count);
    }
    notificationCount.textContent = text;
  }
}

/**
 * Wires up the notifications dropdown once the DOM is ready.
 */
function initNotifications() {
  const notificationsDropdown = document.getElementById(
    "notificationsDropdown"
  );
  if (!notificationsDropdown) {
    console.error("Notifications dropdown element not found");
    return;
  }

  notificationsDropdown.addEventListener("click", fetchNotifications);
  fetchNotifications();
}

document.addEventListener("DOMContentLoaded", initNotifications);
